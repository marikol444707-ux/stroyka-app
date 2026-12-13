import React from 'react';
import {render,screen,waitFor} from '@testing-library/react';
import AccountingSalaryPanel from './AccountingSalaryPanel';
import AccountingSummaryPanel from './AccountingSummaryPanel';
const staff=['мастер','бригадир','субподрядчик'].map((role,i)=>({
  role,id:i+11,companyId:2,name:'Исполнитель '+(i+1),payType:'Оклад',salary:0
}));
const context={mode:'company',selectedCompanyId:2};
const a={id:3,companyId:2,masterId:11,status:'Подписан',totalAmount:256.68,periodEnd:'2026-12-12',workJournalIds:'[11]'};
const acts=[a,{...a,id:4,masterId:12,totalAmount:143.95,workJournalIds:[12],paidAmount:10},
  {...a,id:5,status:'Новый'},{...a,companyId:3,id:6},{...a,id:7,periodEnd:'2026-11-30',workJournalIds:[15]}];
const props={C:{},card:{},inp:{},companyContext:context,salaryMonth:'2026-12',staff,
  matchSearch:()=>true,interimActs:acts,piecework:[{companyId:2,id:1,staffId:11,date:'2026-12-12',workJournalId:11,total:256.68}]};
test('signed acts are accrued once by period and company and cannot also be paid as salary',async()=>{
  const original=global.fetch;
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({companyId:2,month:'2026-12',
    rows:staff.map(s=>({staffId:s.id,amount:0,state:'checked'}))})}));
  try {
    render(<AccountingSalaryPanel {...props}/>);
    await waitFor(()=>expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByText('Начислено').parentElement.querySelector('b')).toHaveTextContent('400,63 ₽');
    expect(screen.getByText(/Сдельщики\/субподряд \(3\)/)).toBeInTheDocument();
    expect(screen.getByText(/Штатные .*\(0\)/)).toBeInTheDocument();
    expect(screen.getByText(/390,63 ₽/)).toBeInTheDocument();
    for (const b of screen.getAllByRole('button',{name:'Выплатить'})) expect(b).toBeDisabled();
  } finally {global.fetch=original;}
});
test('the pending advance report stays visible separately from posted spending',()=>{
  const report={companyId:2,id:2,issuedAmount:500,balance:500,status:'На утверждении'};
  render(<AccountingSummaryPanel C={{}} card={{}} projects={[]} invoices={[]} isLeadership
    selectedCompanyId={2} expByCategory={()=>({})} expenseReports={[report,{...report,id:3,companyId:3},{...report,id:4,status:'Отклонён'}]}/>);
  expect(screen.getByText('Выдано по авансовым отчётам').parentElement.querySelector('b')).toHaveTextContent('500,00 ₽');
  expect(screen.getByText('Всего расходов').parentElement.querySelector('b')).toHaveTextContent('0,00 ₽');
});
