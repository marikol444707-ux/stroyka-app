import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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

test('в бухгалтерии можно выбрать полный календарный месяц, включая високосный февраль', () => {
  const showPreview=jest.fn(), buildM29Content=jest.fn(()=>'<p>Отчёт</p>');
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject={project.name} projects={[project]} showPreview={showPreview} buildM29Content={buildM29Content}
    projectPlanDone={()=>({done:0})} badge={()=>null}
    materialControlSummaryForProject={()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})}/>);
  fireEvent.click(screen.getByText('Материалы и учёт'));
  const month=screen.getByLabelText('Месяц отчёта М-29');
  fireEvent.change(month,{target:{value:'2024-02'}});
  fireEvent.click(screen.getByText('М-29'));
  expect(buildM29Content).toHaveBeenCalledWith(project,'2024-02-01','2024-02-29');
  expect(showPreview).toHaveBeenCalledTimes(1);
  fireEvent.change(month,{target:{value:''}});
  expect(screen.getByRole('button',{name:/М-29/})).toBeDisabled();
});
