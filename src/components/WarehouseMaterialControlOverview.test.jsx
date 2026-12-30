import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import WarehouseMaterialControlOverview from './WarehouseMaterialControlOverview';

jest.mock('./AllProjectsMaterialProjectionReview', () => function Review({projects}) {
  return <div data-testid="full-review">Проверка всех: {projects.length}</div>;
});

const C={danger:'#b91c1c', warning:'#a16207', success:'#047857', warningLight:'#fefce8', bgWhite:'#fff'};
const makeSummary = fields => ({
  planRows:[], suppliedRows:[], invoiceRows:[], deliveryRows:[], movedRows:[],
  masterBalanceRows:[], toBuyRows:[], normOverEstimateRows:[], usedOverControlRows:[],
  outsideRows:[], mismatchRows:[], stockMismatchRows:[], planSum:0, suppliedSum:0,
  ...fields,
});
const projects=[{id:1,name:'Спокойный объект'},{id:2,name:'Нужна сверка'},{id:3,name:'Списание'},{id:4,name:'Смета'},
  {id:5,name:'Перерасход'},{id:6,name:'Нормы'}];
const issues={
  2:{reviewRows:[{}]},3:{usedWithoutIssueRows:[{}]},4:{invalidPlanRows:[{}]},
  5:{usedOverControlRows:[{}]},6:{normWithoutEstimateRows:[{}]},
};
function makeProps(overrides={}) {
  return {
    C, card:{}, btnG:{}, btnB:{}, badge:(color)=>({color}),
    projects, visibleActiveProjects:values=>values,
    materialControlSummaryForProject:p=>makeSummary(issues[p.id]),
    materialReconciliationRows:p=>[{name:'Материал '+p.id,unit:'шт',planQty:p.id}],
    buildMaterialRequirementContent:jest.fn(()=> 'Полная ведомость'), exportToExcel:jest.fn(), showPreview:jest.fn(),
    setSelectedWarehouseProject:jest.fn(), setWarehouseTab:jest.fn(), parseSupplyItems:()=>[], supplyRequests:[],
    ...overrides,
  };
}

test('flags existing review, invalid plan, unissued consumption, overrun and norm gaps instead of showing a green overview',()=>{
  render(<WarehouseMaterialControlOverview {...makeProps()}/>);
  const filter=screen.getByRole('button',{name:'Требуют внимания (5)'});
  expect(filter).toHaveAttribute('aria-pressed','false');
  expect(screen.getByText('Проверить строки: 1')).toBeVisible();
  expect(screen.getByText('Ошибки плана: 1')).toBeVisible();
  expect(screen.getByText('Списано сверх выдачи: 1')).toBeVisible();
  expect(screen.getByText('Расход сверх контроля: 1')).toBeVisible();
  expect(screen.getByText('Норма без сметы: 1')).toBeVisible();
  expect(screen.getByRole('article',{name:'Материалы объекта Списание'})).toHaveStyle('border-left: 4px solid '+C.danger);
  expect(screen.getByRole('article',{name:'Материалы объекта Нужна сверка'})).toHaveStyle('border-left: 4px solid '+C.warning);
  expect(screen.getByRole('article',{name:'Материалы объекта Спокойный объект'})).toHaveStyle('border-left: 4px solid '+C.success);
  fireEvent.click(filter);
  expect(filter).toHaveAttribute('aria-pressed','true');
  expect(screen.getByRole('status')).toHaveTextContent('Найдено 5 из 6. Показано 5 из 5.');
  expect(screen.queryByText('Спокойный объект')).not.toBeInTheDocument();
  expect(screen.getByText('Нужна сверка')).toBeVisible();
  expect(screen.getByTestId('full-review')).toHaveTextContent('Проверка всех: 6');
});

test('filter and search affect only cards; export and the all-project review keep all active projects',()=>{
  const props=makeProps();
  render(<WarehouseMaterialControlOverview {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'Требуют внимания (5)'}));
  const search=screen.getByRole('searchbox',{name:'Поиск объекта по названию или номеру'});
  fireEvent.change(search,{target:{value:' № 3 '}});
  expect(screen.getByRole('status')).toHaveTextContent('Найдено 1 из 6. Показано 1 из 1.');
  expect(screen.getByText('Списание')).toBeVisible();
  expect(screen.queryByText('Нужна сверка')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Excel'}));
  expect(props.exportToExcel.mock.calls[0][0].map(row=>row.Объект)).toEqual(projects.map(p=>p.name));
  expect(screen.getByTestId('full-review')).toHaveTextContent('Проверка всех: 6');
  fireEvent.click(screen.getByRole('button',{name:'Открыть'}));
  expect(props.setSelectedWarehouseProject).toHaveBeenCalledWith('Списание');
  expect(props.setWarehouseTab).toHaveBeenCalledWith('objects');
  fireEvent.click(screen.getByRole('button',{name:'Печать'}));
  expect(props.buildMaterialRequirementContent).toHaveBeenCalledWith('Списание');
  fireEvent.change(search,{target:{value:'не найден'}});
  expect(screen.getByText(/Нет объектов по заданным условиям/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Очистить поиск'}));
  expect(search).toHaveFocus();
  expect(screen.queryByText('Спокойный объект')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Требуют внимания (5)'}));
  expect(screen.getByText('Спокойный объект')).toBeVisible();
});

test('long overview has bounded first page and finds a project beyond it',()=>{
  const all=Array.from({length:43},(_,i)=>({id:i+100,name:'Объект '+(i+100)}));
  render(<WarehouseMaterialControlOverview {...makeProps({projects:all})}/>);
  expect(screen.getAllByRole('button',{name:'Открыть'})).toHaveLength(20);
  expect(screen.queryByText('Объект 142')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Показать ещё (20)'}));
  expect(screen.getAllByRole('button',{name:'Открыть'})).toHaveLength(40);
  fireEvent.click(screen.getByRole('button',{name:'Показать ещё (3)'}));
  expect(screen.getByText('Объект 142')).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'ОБЪЕКТ 142'}});
  expect(screen.getAllByRole('button',{name:'Открыть'})).toHaveLength(1);
  fireEvent.click(screen.getByRole('button',{name:'Очистить поиск'}));
  expect(screen.getAllByRole('button',{name:'Открыть'})).toHaveLength(20);
});

test('empty attention filter is distinct from an empty project list',()=>{
  const {rerender}=render(<WarehouseMaterialControlOverview {...makeProps({projects:[projects[0]]})}/>);
  fireEvent.click(screen.getByRole('button',{name:'Требуют внимания (0)'}));
  expect(screen.getByText('Нет объектов, требующих внимания.')).toBeVisible();
  expect(screen.queryByText('Объектов нет')).not.toBeInTheDocument();
  rerender(<WarehouseMaterialControlOverview {...makeProps({projects:[]})}/>);
  expect(screen.getByText('Объектов нет')).toBeVisible();
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
});

test('an unavailable project blocks the overview and full export, not a false green zero',()=>{
  render(<WarehouseMaterialControlOverview {...makeProps({materialControlSummaryForProject:p=>p.id===2?{unavailable:true,error:'Нет соединения'}:makeSummary({})})}/>);
  expect(screen.getByRole('alert')).toHaveTextContent('Нет соединения');
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Excel'})).not.toBeInTheDocument();
  expect(screen.queryByText('Докупить: 0')).not.toBeInTheDocument();
});
