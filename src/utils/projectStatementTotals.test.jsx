import {render,screen} from '@testing-library/react';
import {buildProjectEconomy,portfolioTotals,projectExpenseCategories} from './projectEconomyUtils';
import {buildDirectorBriefReportDocContent} from './printDocumentBuilders';
import AccountingSummaryPanel from '../components/AccountingSummaryPanel';
import AccountingDocumentsPanel from '../components/AccountingDocumentsPanel';

const project={companyId:2,id:51,name:'Тестовая секция',budget:0,
  estimateSummary:{source:'confirmed',budget:2581705.23,plan:2581705.23,percent:1,done:25000},
  signedActSummary:{count:2,total:400.63}};
const expenses=()=>({works:250,materials:6.68});
const pending={companyId:2,projectId:51,date:'2026-12-12',total:51170.72,status:'На проверке'};
const payments=[{companyId:2,projectId:51,amount:89000}];

test('confirmed work less expenses is separate from signed performer acts and cash',()=>{
  expect(portfolioTotals([project],[],expenses)).toMatchObject({budget:2581705.23,expenses:256.68,profit:24743.32});
  const economy=buildProjectEconomy({project,projectPlanDone:()=>project.estimateSummary,
    projectBudgetSpent:()=>({...expenses(),total:256.68}),workJournal:[pending]});
  expect(economy).toMatchObject({customerClosed:25000,marginClosed:24743.32,customerPlan:2581705.23});
  const props={projects:[project],C:{},card:{},projectPayments:payments,projectPaymentInAmount:p=>p.amount,
    expByCategory:expenses,isLeadership:true,invoices:[]};
  const view=render(<AccountingSummaryPanel {...props}/>);
  expect(screen.getByText('Чистая прибыль').parentElement.querySelector('b')).toHaveTextContent('24 743,32 ₽');
  expect(screen.getByText('Поступило от заказчиков').parentElement.querySelector('b')).toHaveTextContent('89 000,00 ₽');
  view.unmount();
  render(<AccountingDocumentsPanel {...props} btnO={{}} btnG={{}} btnB={{}} accountingDocProject={project.name}
    projectPlanDone={()=>project.estimateSummary} badge={()=>null}
    materialControlSummaryForProject={()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})}/>);
  expect(screen.getByText('Прибыль').parentElement.querySelector('b')).toHaveTextContent('24 743,32 ₽');
});

test('the director report excludes pending work and keeps the API budget',()=>{
  const html=buildDirectorBriefReportDocContent(pending.date,{projects:[project],
    workJournal:[pending,{...pending,status:'Подтверждено',total:256.68}]});
  const body=new DOMParser().parseFromString(html,'text/html').body.textContent.replace(/[\u00a0\u202f]/g,' ');
  expect(body).toContain('Работ за день1');
  expect(body).toContain('2 581 705,23');
  expect(body).toContain('256,68');
});

test('draft entries and contracts cannot produce costs',()=>{
  const cat=projectExpenseCategories({project,manualExpenses:[{...pending,amount:4000},{...pending,status:'Черновик',amount:999}],
    allBrigadeItems:[{...pending,doneQuantity:1,priceBrigade:600}],piecework:[pending]});
  expect(Object.values(cat).reduce((s,n)=>s+n,0)).toEqual(0);
});

test('missing performer settlement is not zero and does not change confirmed revenue',()=>{
  expect(portfolioTotals([{...project,signedActSummary:null}],[],expenses))
    .toMatchObject({closed:null,profit:24743.32});
  expect(portfolioTotals([{...project,signedActSummary:{count:0,total:0}}],[],expenses))
    .toMatchObject({closed:0,profit:24743.32});
});
