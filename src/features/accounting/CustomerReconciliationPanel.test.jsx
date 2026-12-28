import React from 'react';
import {act,fireEvent,render,screen} from '@testing-library/react';
import AccountingDocumentsPanel from '../../components/AccountingDocumentsPanel';
import CustomerReconciliationPanel from './CustomerReconciliationPanel';
import {doc,project} from '../../utils/print/customerReconciliation.fixture';
const response=value=>({ok:true,json:async()=>value});
const preview=jest.fn();
const props={companyId:2,project,card:{},button:{},showPreview:preview};
const change=(label,value)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
beforeEach(()=>{
  preview.mockClear();
  global.fetch=jest.fn().mockImplementation(url=>Promise.resolve(response(url.endsWith('/project-documents')?[doc]:[])));
});
afterEach(()=>jest.restoreAllMocks());
test('load scoped docs, select contract, confirm checked opening and other operations before preview',async()=>{
  render(<CustomerReconciliationPanel {...props}/>);
  fireEvent.click(screen.getByText('Акт сверки с заказчиком'));
  fireEvent.click(screen.getByRole('button',{name:'Загрузить основания сверки'}));
  await screen.findByLabelText('Договор для сверки');
  expect(fetch.mock.calls.map(call=>call[0].split('/').pop())).toEqual(['project-documents','project-payments']);
  expect(fetch.mock.calls.every(call=>call[1].headers['X-Company-Id']==='2')).toBe(true);
  change('Договор для сверки','5');
  change('Начало периода сверки','2026-12-01');
  change('Конец периода сверки','2026-12-28');
  change('Начальное сальдо, ₽','0');
  expect(screen.getByText(/КС-3 № 1/)).toBeInTheDocument();
  const button=screen.getByRole('button',{name:'Предпросмотр акта сверки'});
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(button).toBeEnabled();
  fireEvent.click(screen.getByRole('button',{name:'Добавить операцию сверки'}));
  expect(button).toBeDisabled();
  change('Дата дополнения 1','2026-12-05');
  change('Основание дополнения 1','Выписка');
  change('Операция дополнения 1','credit');
  change('Сумма дополнения 1','50');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button);
  expect(preview).toHaveBeenCalledWith(expect.stringContaining('950,00'),'Акт сверки · черновик');
  expect(fetch).toHaveBeenCalledTimes(2);
  change('Начальное сальдо, ₽','1');
  expect(button).toBeDisabled();
});
test('scope unmount aborts both requests and ignores late result',async()=>{
  let finish=[];
  fetch.mockImplementation(()=>new Promise(resolve=>finish.push(resolve)));
  const view=render(<CustomerReconciliationPanel {...props}/>);
  fireEvent.click(screen.getByText('Акт сверки с заказчиком'));
  fireEvent.click(screen.getByRole('button',{name:'Загрузить основания сверки'}));
  view.unmount();
  expect(fetch.mock.calls.every(call=>call[1].signal.aborted)).toBe(true);
  await act(async()=>finish.forEach(resolve=>resolve(response([doc]))));
  expect(preview).not.toHaveBeenCalled();
});

test('accounting only offers reconciliation in explicitly selected finance company',()=>{
  const base={C:{},card:{},btnB:{},accountingDocProject:project.name,projects:[project],
    projectPlanDone:()=>({done:0}),materialControlSummaryForProject:()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]}),badge:()=>null};
  const {rerender}=render(<AccountingDocumentsPanel {...base} vatCompanyId={null}/>);
  expect(screen.queryByText('Акт сверки с заказчиком')).not.toBeInTheDocument();
  rerender(<AccountingDocumentsPanel {...base} vatCompanyId={4}/>);
  expect(screen.queryByText('Акт сверки с заказчиком')).not.toBeInTheDocument();
  rerender(<AccountingDocumentsPanel {...base} vatCompanyId={2}/>);
  expect(screen.getByText('Акт сверки с заказчиком')).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});
