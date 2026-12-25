import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProjectWeatherTab from './ProjectWeatherTab';
import WeatherPage from '../../components/WeatherPage';
import AppSecondaryPages from '../../components/AppSecondaryPages';
import { createProjectOperationActions } from '../project-operations/projectOperationActions';
import { canWriteProjectWeather, weatherForDate } from '../weather/projectWeather';
import { buildJPRDocContent } from '../../utils/printDocumentBuilders';

const a={id:11,companyId:1,name:'Лицей'}, b={id:12,companyId:1,name:'Лицей'};
const other={id:11,companyId:2,name:'Лицей'};
const date='2026-12-23';
const weatherLog=[
  {id:1,projectId:11,companyId:1,projectName:'Старое название',date,condition:'Снег',temperature:0,windSpeed:0},
  {id:2,projectId:12,companyId:1,projectName:'Лицей',date,condition:'Дождь',temperature:8,windSpeed:12},
  {id:3,projectId:11,companyId:2,projectName:'Лицей',date,condition:'Туман',temperature:99,windSpeed:99},
  {id:4,projectName:'Лицей',date,condition:'Гроза',temperature:44,windSpeed:44},
];
const ui={C:{},card:{},inp:{},btnO:{},btnG:{}};

test('same-name objects have separate weather history and zero remains a measurement',()=>{
  const view=render(<ProjectWeatherTab {...ui} project={a} weatherLog={weatherLog}/>);
  expect(screen.getByText(/Снег · 0°C · ветер 0 м\/с/)).toBeVisible();
  expect(screen.queryByText(/Дождь|Туман|Гроза/)).toBeNull();
  view.rerender(<ProjectWeatherTab {...ui} project={b} weatherLog={weatherLog}/>);
  expect(screen.getByText(/Дождь · 8°C · ветер 12 м\/с/)).toBeVisible();
  expect(screen.queryByText(/Снег|Туман|Гроза/)).toBeNull();
  expect(weatherForDate(weatherLog,other,date)).toMatchObject({id:3});
  expect(weatherForDate(weatherLog,a,'2026-12-24')).toBeUndefined();
});

test('object observation uses exact project, keeps draft after failure and clears after confirmation',async()=>{
  const saveCompanyRecord=jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const resetGlobalForm=jest.fn();
  const {saveWeather}=createProjectOperationActions({saveCompanyRecord,setNewWeather:resetGlobalForm,newWeather:{projectId:99,projectName:'Другой объект'}});
  render(<ProjectWeatherTab {...ui} project={b} weatherLog={[]} canWrite saveWeather={saveWeather}/>);
  fireEvent.click(screen.getByRole('button',{name:'Добавить наблюдение'}));
  fireEvent.click(screen.getByRole('button',{name:'Сохранить наблюдение'}));
  expect(await screen.findByText('Укажите дату наблюдения.')).toBeVisible();
  expect(saveCompanyRecord).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Дата наблюдения'),{target:{value:date}});
  fireEvent.change(screen.getByLabelText('Температура (°C)'),{target:{value:'-3'}});
  fireEvent.change(screen.getByLabelText('Ветер (м/с)'),{target:{value:'0'}});
  fireEvent.click(screen.getByRole('button',{name:'Сохранить наблюдение'}));
  expect(await screen.findByText(/Запись не подтверждена/)).toBeVisible();
  expect(screen.getByLabelText('Температура (°C)')).toHaveValue(-3);
  fireEvent.click(screen.getByRole('button',{name:'Сохранить наблюдение'}));
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Сохранить наблюдение'})).toBeNull());
  expect(saveCompanyRecord).toHaveBeenCalledTimes(2);
  expect(saveCompanyRecord).toHaveBeenLastCalledWith(expect.objectContaining({kind:'weather',projectId:12,projectName:'Лицей',date,temperature:-3,windSpeed:0}));
  expect(resetGlobalForm).not.toHaveBeenCalled();
});

test('switching object or read-only state never reuses another observation draft',()=>{
  const props={...ui,weatherLog:[],saveWeather:jest.fn(),canWrite:true};
  const view=render(<ProjectWeatherTab {...props} project={a}/>);
  fireEvent.click(screen.getByRole('button',{name:'Добавить наблюдение'}));
  fireEvent.change(screen.getByLabelText('Примечание'),{target:{value:'Начато на объекте 11'}});
  view.rerender(<ProjectWeatherTab {...props} project={b}/>);
  expect(screen.queryByLabelText('Примечание')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Добавить наблюдение'}));
  expect(screen.getByLabelText('Примечание')).toHaveValue('');
  view.rerender(<ProjectWeatherTab {...props} project={b} canWrite={false}/>);
  expect(screen.queryByRole('button',{name:'Добавить наблюдение'})).toBeNull();
  expect(props.saveWeather).not.toHaveBeenCalled();
});

test('legacy weather route shows observations even with saved old JPR tab; no duplicate works registry',()=>{
  const openProjectWeather=jest.fn();
  render(<WeatherPage {...ui} projects={[a,b]} weatherLog={weatherLog.slice(0,2).concat(weatherLog[3])} weatherTab="jpr" openProjectWeather={openProjectWeather}/>);
  expect(screen.getByText(/Лицей · объект №11/)).toBeVisible();
  expect(screen.getByText(/Лицей · объект №12/)).toBeVisible();
  expect(screen.getByText(/Исторические наблюдения без привязки/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'ЖПР'})).toBeNull();
  expect(screen.queryByText(/работ ·/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Открыть погоду объекта №12'}));
  expect(openProjectWeather).toHaveBeenCalledWith(b);
});

test('work journal prints weather and 8/12 m for the corresponding project only',()=>{
  const workJournal=[{id:1,companyId:1,projectId:11,project:'Лицей',date,status:'Подтверждено',description:'Монтаж А',quantity:8,unit:'м'},
    {id:2,companyId:1,projectId:12,project:'Лицей',date,status:'Подтверждено',description:'Монтаж Б',quantity:12,unit:'м'}];
  const context={projects:[a,b,other],workJournal,weatherLog};
  const first=buildJPRDocContent(a,context), second=buildJPRDocContent(b,context);
  expect(first).toContain('Снег, 0°C');
  expect(first).toContain('Монтаж А');
  expect(first).toContain('>8</td>');
  expect(first).not.toMatch(/Дождь|Монтаж Б|Туман|Гроза/);
  expect(second).toContain('Дождь, 8°C');
  expect(second).toContain('Монтаж Б');
  expect(second).toContain('>12</td>');
  expect(second).not.toMatch(/Снег|Монтаж А|Туман|Гроза/);
});

test('project write follows the established field role and selected company',()=>{
  const user={id:7,role:'прораб'}, ctx={mode:'company',selectedCompanyId:1,selectedCompany:{companyId:1,role:'прораб'}};
  expect(canWriteProjectWeather(a,ctx,user)).toBe(true);
  expect(canWriteProjectWeather(other,ctx,user)).toBe(false);
  expect(canWriteProjectWeather(a,{...ctx,mode:'all_companies'},user)).toBe(false);
  expect(canWriteProjectWeather(a,{...ctx,selectedCompany:{companyId:1,role:'директор'}},user)).toBe(false);
  expect(canWriteProjectWeather(a,{...ctx,readOnly:true},user)).toBe(false);
  expect(canWriteProjectWeather(a,ctx,{...user,supportDataSession:{id:2}})).toBe(false);
  expect(canWriteProjectWeather(a,{...ctx,selectedCompany:{companyId:1,role:'главный_инженер'}},user)).toBe(true);
});


test('the legacy link opens the selected project and weather tab, not an ambiguous name',async()=>{
  const actions={canAccess:()=>true,visibleProjects:rows=>rows,navigateTo:jest.fn(),setExpandedProject:jest.fn(),setActiveProjectTab:jest.fn(),setActiveTabGroup:jest.fn(),setShowArchive:jest.fn()};
  render(<React.Suspense fallback={null}><AppSecondaryPages activePage="weather" ui={ui} constants={{}} state={{
    projects:[a,b,other],weatherLog:weatherLog.slice(0,2),companyContext:{mode:'company',selectedCompanyId:1}
  }} actions={actions}/></React.Suspense>);
  fireEvent.click(await screen.findByRole('button',{name:'Открыть погоду объекта №12'}));
  expect(screen.getAllByRole('button',{name:'Открыть погоду объекта №11'})).toHaveLength(1);
  expect(actions.navigateTo).toHaveBeenCalledWith('projects');
  expect(actions.setExpandedProject).toHaveBeenCalledWith(12);
  expect(actions.setActiveProjectTab).toHaveBeenCalledWith('Погода');
  expect(actions.setActiveTabGroup).toHaveBeenCalledWith('work');
  expect(actions.setShowArchive).toHaveBeenCalledWith(false);
});
