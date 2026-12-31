import React from 'react';
import { createAppPrintBuilders } from '../utils/appPrintBuilders';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AccountingDocumentsPanel from './AccountingDocumentsPanel';
import { buildM29Rows, buildM29ReportContent } from '../utils/materialDocumentUtils';
import { sanitizeDocumentHtml } from '../utils/safeHtml';

const project = {id:7,companyId:3,name:'Участок А'};
const material = {name:'Грунт <тест>',quantity:4,unit:'кг',normQuantity:3.75,normSource:'Карточка <А>'};
const work = {id:5,date:'2024-02-29',description:'Окраска',projectId:7,companyId:3,status:'Подтверждено',
  quantity:2,unit:'м²',materialsUsed:[material]};
const data = {project,projects:[project],periodFrom:'2024-02-01',periodTo:'2024-02-29',
  printDocContext:{companyRequisites:{companyId:3,fullName:'Тестовая компания'}}};

test('М-29 использует объёмную норму без повторного умножения и не подменяет факт выдачей', () => {
  const params = {...data,workJournal:[work,{...work,companyId:4},{...work,projectId:8},
    {...work,date:'2024-03-01'},{...work,status:'На проверке'},{...work,status:'Отклонено'},
    {...work,companyId:null},{...work,status:'Аннулировано',materialAccountingVersion:2}],
    materialTransfers:[{projectId:7,companyId:3,transferDate:'2024-02-12',materialName:material.name,unit:'кг',quantity:11,signed:true}]};
  const rows=buildM29Rows(params);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({fact:4,norm:3.75,plan:null,issued:11,accepted:11,unapproved:4});
  const html=sanitizeDocumentHtml(buildM29ReportContent(params));
  expect(html).toContain('Грунт &lt;тест&gt;');
  expect(html).toContain('Карточка &lt;А&gt;');
  expect(html).toContain('>+0,25</td>');
  expect(html).toContain('Списать на себестоимость');
  expect(html).toContain('по непринятым работам');
  expect(buildM29ReportContent(params)).toEqual(buildM29ReportContent(params));
});

test('М-29 исключает сравнение при неполной норме и разделяет единицы и компании', () => {
  const params={...data,workJournal:[work,{...work,id:6,materialsUsed:JSON.stringify([
    {...material,quantity:3,normQuantity:0},{...material,unit:'л',quantity:0,normQuantity:2}])}],
    printDocContext:{companyRequisites:{companyId:9,fullName:'Чужая организация'}}};
  expect(buildM29Rows(params)).toEqual(expect.arrayContaining([
    expect.objectContaining({fact:7,norm:null,unit:'кг'}),expect.objectContaining({fact:0,norm:2,unit:'л'}),
  ]));
  const html=buildM29ReportContent(params);
  expect(html).toContain('Нормы заполнены не для всех работ');
  expect(html).toContain('>-2</td>');
  expect(html).not.toMatch(/Чужая организация|NaN|undefined|>\+3,25</);
  expect(buildM29ReportContent({...data,project:project.name,projects:[project,{...project,id:8}]})).toContain('Выберите объект');
});

test('М-29 не показывает ложный итог при повреждённых данных', () => {
  for (const materialsUsed of ['broken', [{...material,quantity:'???'}],[{...material,unit:''}]]) {
    expect(buildM29ReportContent({...data,workJournal:[{...work,materialsUsed}]})).toContain('Не удалось сверить');
  }
});

const profile={companyId:3,fullName:'Тестовая компания',inn:'1234567890'};
const profileResponse={ok:true,json:async()=>profile};
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

function openReport() {
  const showPreview=jest.fn(), buildM29Content=jest.fn(()=>'<p>Отчёт</p>');
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject={project.name} projects={[project]} showPreview={showPreview} buildM29Content={buildM29Content}
    projectPlanDone={()=>({done:0})} badge={()=>null}
    materialControlSummaryForProject={()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})}/>);
  fireEvent.click(screen.getByText('Материалы и учёт'));
  const month=screen.getByLabelText('Месяц отчёта М-29 и М-8');
  fireEvent.change(month,{target:{value:'2024-02'}});
  fireEvent.click(screen.getByText('М-29'));
  return {month, showPreview, buildM29Content};
}

test('М-29 запрашивает весь високосный февраль одной компании и объекта без лимита списка', async () => {
  const rows = Array.from({length:201}, (_,i) => ({...work,id:i+1,materialsUsed:i===200 ? [material] : []}));
  const transfers = [{companyId:3,projectId:7,transferDate:'2024-02-13',signed:true,
    materialName:material.name,unit:'кг',quantity:6}];
  global.fetch = jest.fn(async url=>url.endsWith('/company-requisites')?profileResponse:
    {ok:true,json:async()=>url.endsWith('/material-transfers') ? transfers : rows});
  const {month,showPreview,buildM29Content}=openReport();
  await waitFor(()=>expect(showPreview).toHaveBeenCalledTimes(1));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringMatching(/[/]work-journal[?]project_id=7&date_from=2024-02-01&date_to=2024-02-29$/),
    expect.objectContaining({headers:{'X-Company-Mode':'company','X-Company-Id':'3'}}));
  expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/[/]material-transfers$/),
    expect.objectContaining({cache:'no-store',headers:{'X-Company-Mode':'company','X-Company-Id':'3'}}));
  expect(buildM29Content).toHaveBeenCalledWith(project,'2024-02-01','2024-02-29',rows,profile,transfers);
  const builders=createAppPrintBuilders({projects:[project],printDocContext:()=>({}),materialTransfers:[]});
  const report=document.createElement('div');
  report.innerHTML=builders.buildM29Content(...buildM29Content.mock.calls[0]);
  expect(report.textContent).toContain(material.name);
  const issues=within(report).getAllByRole('table').pop();
  const line=within(issues).getAllByRole('row')[1];
  expect(within(line).getAllByRole('cell').slice(3,5).map(cell=>cell.textContent)).toEqual(['6','6']);
  fireEvent.change(month,{target:{value:''}});
  expect(screen.getByRole('button',{name:/М-29/})).toBeDisabled();
});

test.each([{ok:false},{ok:true,json:async()=>null},{ok:true,json:async()=>[{...work,companyId:9}]},
  {ok:true,json:async()=>[{...work,projectId:9}]}])('М-29 не печатает неподтверждённый журнал %#',async response=>{
  global.fetch=jest.fn(async url=>url.endsWith('/company-requisites')?profileResponse:response);
  const {showPreview}=openReport();
  expect(await screen.findByText(/Не удалось проверить журнал/)).toBeVisible();
  expect(showPreview).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:/М-29/})).toBeEnabled();
});

test.each([{ok:false},{ok:true,json:async()=>null},{ok:true,json:async()=>[{companyId:4}]}])(
  'М-29 не печатает нули при ошибке или чужом реестре выдач %#', async response=>{
    global.fetch=jest.fn(async url=>url.endsWith('/company-requisites')?profileResponse:
      url.endsWith('/material-transfers')?response:{ok:true,json:async()=>[work]});
    const {showPreview}=openReport();
    expect(await screen.findByText(/Не удалось проверить журнал/)).toBeVisible();
    expect(showPreview).not.toHaveBeenCalled();
  });

test('смена месяца отменяет старую печать, даже если ответ пришёл позже',async()=>{
  let finish;
  global.fetch=jest.fn(url=>url.endsWith('/company-requisites')?Promise.resolve(profileResponse):
    url.endsWith('/material-transfers')?new Promise(resolve=>{finish=resolve;}):Promise.resolve({ok:true,json:async()=>[work]}));
  const {month,showPreview}=openReport();
  const report=screen.getByRole('button',{name:/М-29/});
  expect(report).toHaveAttribute('aria-disabled','true');
  report.focus();
  fireEvent.click(report);
  expect(report).toHaveFocus();
  expect(global.fetch).toHaveBeenCalledTimes(3); // журнал, выдачи и реквизиты
  expect(global.fetch.mock.calls[0][1].signal.aborted).toBe(false);
  fireEvent.change(month,{target:{value:'2024-03'}});
  expect(global.fetch.mock.calls[0][1].signal.aborted).toBe(true);
  expect(report).not.toHaveAttribute('aria-disabled');
  await act(async()=>finish({ok:true,json:async()=>[]}));
  expect(showPreview).not.toHaveBeenCalled();
});
