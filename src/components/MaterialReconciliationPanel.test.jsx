import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import MaterialReconciliationPanel from './MaterialReconciliationPanel';

const project = { companyId: 7, id: 11, name: 'Тестовый объект' };
const rows = Array.from({length: 61}, (_, index) => ({
  key: 'material-' + (index + 1), name: 'Материал ' + (index + 1), unit: 'шт',
  sections: index===60 ? ['Отделка'] : [], workRefs: index===60 ? ['Укладка плитки'] : [],
  aliases: index===60 ? ['Керамогранит'] : [], planQty: 1,
  requested: 0, inTransit: 0, invoiceReceived: 0, supplyReceived: 0, movedNet: 0,
  supplied: 0, issued: 0, used: 0, masterBalance: 0, stock: 0, expectedStock: 0, toBuy: 1,
}));
const summary = list => ({
  rows: list, planRows: list, toBuyRows: list, planSum: 1234,
  suppliedRows: [], invoiceRows: [], deliveryRows: [], movedRows: [], masterBalanceRows: [],
  reviewRows: [], outsideRows: [], mismatchRows: [], stockMismatchRows: [],
});
const setup = (overrides = {}) => ({
  project, options: {limit:25}, C:{}, card:{}, btnB:{}, tbl:{}, tblH:{}, tblC:{},
  badge: () => ({}), fmtMeasure: (value, unit) => [value,unit].join(' '),
  materialControlSummaryForProject: () => summary(rows),
  materialControlStatus: () => ({label:'Докупить'}),
  renderMaterialAliasControls: () => null, renderMaterialSupplyAction: () => null,
  buildMaterialRequirementContent: jest.fn(()=>'Вся ведомость'), showPreview: jest.fn(),
  isFinanceRole: true, ...overrides,
});

test('pages through the full warehouse reconciliation with bounded DOM and unchanged summary', () => {
  const props = setup();
  render(<MaterialReconciliationPanel {...props}/>);
  const table = () => within(screen.getByRole('region',{name:'Таблица контроля материалов'}));
  const back = screen.getByRole('button',{name:'Назад'});
  const next = screen.getByRole('button',{name:'Далее'});
  expect(back).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Показано 1–25 из 61');
  expect(table().getAllByRole('row')).toHaveLength(26);
  expect(screen.queryByText('Материал 26')).not.toBeInTheDocument();
  fireEvent.click(next);
  expect(screen.getByRole('status')).toHaveTextContent('Показано 26–50 из 61');
  expect(screen.getByText('Материал 26')).toBeInTheDocument();
  expect(screen.queryByText('Материал 1')).not.toBeInTheDocument();
  fireEvent.click(next);
  expect(screen.getByRole('status')).toHaveTextContent('Показано 51–61 из 61');
  expect(table().getAllByRole('row')).toHaveLength(12);
  expect(screen.getByText('Материал 61')).toBeInTheDocument();
  expect(next).toBeDisabled();
  expect(screen.getByText('По смете').parentElement).toHaveTextContent('61');
  fireEvent.click(screen.getByRole('button',{name:'Печать'}));
  expect(props.buildMaterialRequirementContent).toHaveBeenCalledWith(project.name);
  expect(props.showPreview).toHaveBeenCalledWith('Вся ведомость','Потребность материалов — '+project.name);
  fireEvent.click(back);
  expect(screen.getByText('Материал 26')).toBeInTheDocument();
});

test.each(['КЕРАМОГРАНИТ','отделка','укладка плитки','материал 61'])('searches beyond the first page by %s without filtering totals or print', query => {
  const props=setup();
  render(<MaterialReconciliationPanel {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'Далее'}));
  const search = screen.getByRole('searchbox',{name:'Поиск материала, раздела или работы'});
  fireEvent.change(search,{target:{value:query}});
  expect(screen.getByRole('status')).toHaveTextContent('Найдено 1 из 61. Показано 1–1 из 1.');
  expect(screen.getByText('Материал 61')).toBeInTheDocument();
  expect(screen.queryByText('Материал 26')).not.toBeInTheDocument();
  expect(screen.getByText('По смете').parentElement).toHaveTextContent('61');
  fireEvent.click(screen.getByRole('button',{name:'Печать'}));
  expect(props.buildMaterialRequirementContent).toHaveBeenCalledWith(project.name);
  fireEvent.change(search,{target:{value:'нет такого материала'}});
  expect(screen.getByText(/По поиску ничего не найдено/)).toBeInTheDocument();
  expect(screen.queryByText('Нет сметных материалов и движений по объекту.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Очистить поиск'}));
  expect(search).toHaveFocus();
  expect(screen.getByText('Материал 1')).toBeInTheDocument();
});

test('a different project, including the same name in another company, starts at page one with no previous search', () => {
  const props = setup();
  const {rerender}=render(<MaterialReconciliationPanel {...props}/>);
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'Материал 61'}});
  rerender(<MaterialReconciliationPanel {...props} project={{...project,companyId:8}}/>);
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(screen.getByText('Материал 1')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Далее'}));
  rerender(<MaterialReconciliationPanel {...props} project={{...project,companyId:8,id:12}}/>);
  expect(screen.getByRole('status')).toHaveTextContent('Показано 1–25 из 61');
});

test('reducing the loaded list clamps the page and never shows a false empty state', () => {
  const props=setup();
  const {rerender}=render(<MaterialReconciliationPanel {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'Далее'}));
  fireEvent.click(screen.getByRole('button',{name:'Далее'}));
  rerender(<MaterialReconciliationPanel {...props} materialControlSummaryForProject={()=>summary(rows.slice(0,26))}/>);
  expect(screen.getByRole('status')).toHaveTextContent('Показано 26–26 из 26');
  expect(screen.getByText('Материал 26')).toBeInTheDocument();
});

test('unavailable snapshot and confirmed empty project stay distinct and unavailable cannot print', () => {
  const props=setup();
  const {rerender}=render(<MaterialReconciliationPanel {...props} materialControlSummaryForProject={()=>({unavailable:true,error:'Нет соединения'})}/>);
  expect(screen.getByRole('alert')).toHaveTextContent('Нет соединения');
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Печать'})).not.toBeInTheDocument();
  rerender(<MaterialReconciliationPanel {...props} materialControlSummaryForProject={()=>summary([])}/>);
  expect(screen.getByText('Нет сметных материалов и движений по объекту.')).toBeInTheDocument();
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
});
