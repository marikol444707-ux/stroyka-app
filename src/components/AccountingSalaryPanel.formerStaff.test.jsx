import React from 'react';
import {render, screen, within, waitFor} from '@testing-library/react';
import AccountingSalaryPanel from './AccountingSalaryPanel';

const originalFetch = global.fetch;
afterEach(()=>{global.fetch=originalFetch;});
const props = {
  C:{}, card:{}, inp:{}, salaryEdits:{}, payrollExtras:{}, piecework:[],
  salaryMonth:'2026-12', companyContext:{mode:'company',selectedCompanyId:4},
  matchSearch:()=>true, listSearch:'', paySalary:jest.fn(),
  staff:[
    {id:11,companyId:4,name:'Бывший сотрудник',status:'Уволен',salary:80000,payType:'оклад'},
    {id:12,companyId:4,name:'Бывшая сотрудница',status:'Уволена',salary:80000,payType:'оклад'},
    {id:13,companyId:4,name:'Работающий',status:'Активен',salary:10000,payType:'оклад'},
    {id:14,companyId:5,name:'Другая компания',status:'Уволен',salary:80000,payType:'оклад'},
    {id:15,name:'Без компании',status:'Архив',salary:80000,payType:'оклад'},
  ],
  salaryPayments:[
    {id:1,staffId:11,staffName:'Бывший сотрудник',month:'2026-12',amount:1000,paidDate:'2026-12-20'},
    {id:2,staffId:11,staffName:'Бывший сотрудник',month:'2026-12',amount:500,paidDate:'2026-12-23'},
    {id:2,staffId:11,staffName:'Бывший сотрудник',month:'2026-12',amount:500,paidDate:'2026-12-23'},
    {id:3,staffId:12,staffName:'Бывшая сотрудница',month:'2026-12',amount:200},
    {id:4,staffId:11,staffName:'Прошлый месяц',month:'2026-11',amount:1100},
    {id:5,staffId:13,staffName:'Работающий',month:'2026-12',amount:8700},
    {id:6,staffId:14,staffName:'Другая компания',month:'2026-12',amount:800},
    {id:7,staffId:15,staffName:'Без компании',month:'2026-12',amount:800},
    {id:8,staffId:11,staffName:'Несовпавший контекст',companyId:5,month:'2026-12',amount:900},
  ],
};
function mockTools(company=4,month='2026-12'){
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({companyId:company,month,rows:[]})}));
}

test('recorded former-staff payments remain visible but not recalculated or payable',async()=>{
  mockTools();
  render(<AccountingSalaryPanel {...props}/>);
  await waitFor(()=>expect(screen.queryByRole('alert')).toBeNull());
  const history=screen.getByRole('region',{name:'Записанные выплаты бывшим сотрудникам'});
  expect(within(history).getAllByText('Бывший сотрудник')).toHaveLength(2);
  expect(within(history).getByText('Бывшая сотрудница')).toBeInTheDocument();
  expect(within(history).getByText('500,00 ₽')).toBeInTheDocument();
  expect(within(history).getByText('200,00 ₽')).toBeInTheDocument();
  for(const value of ['Прошлый месяц','Работающий','Другая компания','Без компании','Несовпавший контекст'])
    expect(within(history).queryByText(value)).toBeNull();
  expect(within(history).queryByRole('button')).toBeNull();
  expect(screen.getByText('Начислено').parentElement.querySelector('b')).toHaveTextContent('10 000,00 ₽');
  expect(props.paySalary).not.toHaveBeenCalled();
});

test('switching month or selected company uses exact staff and payment month',async()=>{
  mockTools(4,'2026-11');
  const view=render(<AccountingSalaryPanel {...props} salaryMonth="2026-11"/>);
  await waitFor(()=>expect(screen.queryByRole('alert')).toBeNull());
  expect(within(screen.getByRole('region',{name:'Записанные выплаты бывшим сотрудникам'})).getByText('Прошлый месяц')).toBeInTheDocument();
  mockTools(5,'2026-12');
  view.rerender(<AccountingSalaryPanel {...props} companyContext={{mode:'company',selectedCompanyId:5}}/>);
  await waitFor(()=>expect(screen.queryByRole('alert')).toBeNull());
  const history=screen.getByRole('region',{name:'Записанные выплаты бывшим сотрудникам'});
  expect(within(history).getByText('Другая компания')).toBeInTheDocument();
  expect(within(history).queryByText('Бывший сотрудник')).toBeNull();
});
