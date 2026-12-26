import {useState} from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import Nav from './AccountingTabsNav';
import Calculation from './ProjectBrigadeCalculationTab';
import Combine from './supply/CombineRequests';
import {SUPPLIER_CATEGORIES} from '../constants/catalogs';
import {buildProjectEconomy,projectExpenseCategories,projectBudgetSpentSummary,portfolioTotals} from '../utils/projectEconomyUtils';

test.each(['директор','бухгалтер','зам_директора'])('payroll access for %s', role=>{
  function Navigation() {
    const [tab,setTab] = useState('summary');
    return <Nav role={role} accountingTab={tab} setAccountingTab={setTab} setShowForm={jest.fn()}/>;
  }
  render(<Navigation/>);
  fireEvent.click(screen.getByRole('button',{name:'Расчёты с людьми'}));
  expect(screen.getByRole('button',{name:'Авансовые отчёты'})).toBeEnabled();
  expect(Boolean(screen.queryByText(/Зарплата/))).toBe(role!=='зам_директора');
  expect(Boolean(screen.queryByText(/Закрытие/))).toBe(role!=='зам_директора');
  fireEvent.click(screen.getByRole('button',{name:'Деньги'}));
  expect(screen.getByRole('button',{name:'Платежи',pressed:true})).toBeEnabled();
});
test('estimator sees brigade calculation and settlement',()=>{
  render(<Calculation user={{role:'сметчик'}} project={{id:2,companyId:3,name:'Каркас'}} brigadeContracts={[
    {id:4,companyId:3,projectId:2,projectName:'Каркас',brigadeName:'Первая',status:'Подписан',totalAmount:123,doneAmount:123}
  ]} C={{}}/>);
  expect(screen.getByText('Расчёт с бригадой')).toBeInTheDocument();
  expect(screen.getByText('Всего к оплате бригадам').parentElement).toHaveTextContent('123,00');
});
test('supplement changes contract value only, receipts and labor count once',()=>{
  const project={id:2,companyId:3,name:'Каркас',estimateSummary:{source:'confirmed',done:5000}};
  const row={projectId:2,companyId:3,project:'Каркас'};
  const categories=projectExpenseCategories({project,
    workJournal:[{...row,status:'Подтверждено',executionTotal:400.63}],
    materialControlSummaryForProject:()=>({suppliedSum:200}),
    unexpectedWorksList:[{...row,total:4000,status:'Утверждено'}],isApprovedEstimateChangeStatus:()=>true});
  expect(projectBudgetSpentSummary(project,categories).total).toBe(600.63);
  expect(buildProjectEconomy({project,projectBudgetSpent:()=>projectBudgetSpentSummary(project,categories)}).marginClosed).toBe(4399.37);
  expect(portfolioTotals([project],[],()=>categories)).toMatchObject({expenses:600.63,profit:4399.37});
});
test('foreman selects category when source requests have none',async()=>{
  const original=global.fetch;
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({id:11})});
  try{
    render(<Combine companyId={2} requests={[1,2].map(id=>({id,companyId:2,projectId:3,status:'Новая',requestedByRole:'мастер'}))} refreshData={jest.fn()} API=""/>);
    screen.getAllByRole('checkbox').forEach(x=>fireEvent.click(x));
    fireEvent.change(screen.getByLabelText('Категория поставщиков'),{target:{value:SUPPLIER_CATEGORIES[0]}});
    fireEvent.click(screen.getByText(/Объединить/));
    await waitFor(()=>expect(global.fetch).toHaveBeenCalled());
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).category).toBe(SUPPLIER_CATEGORIES[0]);
  }finally{global.fetch=original;}
});
