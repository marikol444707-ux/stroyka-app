import React, {useState} from 'react';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {Check, Plus, X, Trash2} from 'lucide-react';
import {createProjectStageForm} from '../project-operations/projectOperationInitialForms';
import {createProjectOperationActions} from '../project-operations/projectOperationActions';
import ProjectStagesTab from './ProjectStagesTab';

const school = {id:5, companyId:2, name:'Школа'};
const stage = {id:12, companyId:2, projectId:5, name:'Монтаж', status:'В работе', progress:25};
function Page({project=school, projectStages=[stage], canEdit=true}) {
  const [newStage,setNewStage] = useState(createProjectStageForm);
  const [showForm,setShowForm] = useState(false);
  const actions = createProjectOperationActions({API:'/api',newStage,setNewStage,refreshData:async()=>{}});
  return <ProjectStagesTab {...actions} C={{}} card={{}} badge={()=>({})} isProrab={()=>canEdit}
    STAGE_STATUSES={['Не начат','В работе','Завершён','Заморожен','Просрочен']}
    {...{Check, Plus, X, Trash2, newStage, setNewStage, showForm, setShowForm, project, projectStages}}/>;
}

const originalFetch = global.fetch;
beforeEach(()=>{ global.fetch = jest.fn().mockResolvedValue({ok:true}); });
afterEach(()=>{ global.fetch = originalFetch; jest.restoreAllMocks(); });
const click = name=>fireEvent.click(screen.getByRole('button',{name}));
const change = (label,value)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});

test('чтение только по паре компания и объект, без действий и скрытых сведений',()=>{
  const other = {...stage,name:'Чужой',projectName:school.name};
  render(<Page canEdit={false} projectStages={[stage,{...other,projectId:6},{...other,companyId:9},
    {...other,companyId:null},{...other,projectId:null}]}/>);
  expect(screen.getByText('Завершено 0 из 1')).toBeVisible();
  expect(screen.getByText('Сроки не указаны')).toBeVisible();
  expect(screen.queryByText(/Чужой|Ответственный/)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
});

test('просрочка только у незавершённых, границы прогресса и пустой ответственный',()=>{
  const row = {...stage,endDate:'2019-10-12',progress:130,responsible:''};
  render(<Page projectStages={[row,{...row,id:13,name:'Фасад',status:'Завершён',responsible:'Петров'}]}/>);
  expect(screen.getByText('Завершено 1 из 2')).toBeVisible();
  expect(screen.getByText(/12.10.2019 · срок истёк/)).toBeVisible();
  expect(screen.getByText('Ответственный не назначен')).toBeVisible();
  expect(screen.getByRole('progressbar',{name:'Выполнено · Монтаж'})).toHaveAttribute('value','100');
});

test('черновик не виден в одноимённом объекте, другой компании или после потери прав',()=>{
  const {rerender} = render(<Page/>);
  click('Добавить этап');
  change('Название этапа','Старый');
  rerender(<Page canEdit={false}/>);
  expect(screen.queryByRole('textbox')).toBeNull();
  rerender(<Page project={{...school,companyId:4}}/>);
  expect(screen.queryByRole('textbox')).toBeNull();
  rerender(<Page project={{...school,id:6}}/>);
  expect(screen.queryByRole('textbox')).toBeNull();
  click('Добавить этап');
  expect(screen.getByLabelText('Название этапа')).toHaveValue('');
  change('Название этапа','Отменён');
  click('Отмена');
  click('Добавить этап');
  expect(screen.getByLabelText('Название этапа')).toHaveValue('');
  expect(global.fetch).not.toHaveBeenCalled();
});

test('пустое имя и обратные даты блокируют запись, успешный POST закрывает форму',async()=>{
  render(<Page/>);
  click('Добавить этап');
  change('Название этапа','   ');
  expect(screen.getByText('Сохранить')).toBeDisabled();
  change('Название этапа','Покраска');
  change('Начало','2027-01-03');
  change('Окончание','2027-01-01');
  expect(screen.getByRole('alert')).toHaveTextContent('раньше начала');
  expect(screen.getByText('Сохранить')).toBeDisabled();
  expect(global.fetch).not.toHaveBeenCalled();
  change('Окончание','2027-01-03');
  click('Сохранить');
  await screen.findByText('Добавить этап');
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const [url,opts] = global.fetch.mock.calls[0];
  expect([url,opts.method]).toEqual(['/api/project-stages','POST']);
  expect(JSON.parse(opts.body)).toMatchObject({name:'Покраска',projectId:5,companyId:2,endDate:'2027-01-03'});
});

test('ответ с задержкой не стирает новый черновик, повторная запись заблокирована',async()=>{
  let resolveSave;
  global.fetch.mockReturnValueOnce(new Promise(resolve=>{resolveSave=resolve;}));
  const {rerender} = render(<Page/>);
  click('Добавить этап');
  change('Название этапа','Первый');
  click('Сохранить');
  expect(screen.getByLabelText('Название этапа')).toBeDisabled();
  rerender(<Page project={{...school,id:6}}/>);
  click('Добавить этап');
  change('Название этапа','Второй');
  await act(async()=>{resolveSave({ok:true});});
  expect(screen.getByLabelText('Название этапа')).toHaveValue('Второй');
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('отказ сервера сохраняет заполненные поля',async()=>{
  jest.spyOn(window,'alert').mockImplementation(()=>{});
  global.fetch.mockResolvedValueOnce({ok:false,status:409});
  render(<Page/>);
  click('Добавить этап');
  change('Название этапа','Мой этап');
  click('Сохранить');
  await waitFor(()=>expect(screen.getByText('Сохранить')).toBeEnabled());
  expect(screen.getByLabelText('Название этапа')).toHaveValue('Мой этап');
  expect(window.alert).toHaveBeenCalledTimes(1);
});

test('смена статуса не перезаписывает сроки и другие сведения',async()=>{
  render(<Page/>);
  change('Статус этапа Монтаж','Завершён');
  await waitFor(()=>expect(global.fetch).toHaveBeenCalledTimes(1));
  const [url,opts] = global.fetch.mock.calls[0];
  expect([url,opts.method,JSON.parse(opts.body)]).toEqual(['/api/project-stages/12','PUT',{id:12,status:'Завершён'}]);
});
