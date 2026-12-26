import {render,screen} from '@testing-library/react';
import {buildProjectEconomy, portfolioTotals, projectProfit} from './projectEconomyUtils';
import AccountingSummaryPanel from '../components/AccountingSummaryPanel';
import ProjectEconomyPanel from '../components/ProjectEconomyPanel';

const project = {id:8,companyId:2,name:'Цех',signedActSummary:{count:1,total:80000}};
const categories = () => ({works:70000});
const confirmed = done => ({...project,estimateSummary:{source:'confirmed',done}});

test.each([undefined,{done:80000},{source:'manual',done:80000},{source:'confirmed',done:null}])(
  'FIN-08: contractor settlement cannot supply customer revenue (%j)', estimateSummary => {
    const row = {...project,estimateSummary};
    expect(projectProfit(row,70000)).toBeNull();
    expect(portfolioTotals([row],[],categories)).toMatchObject({closed:80000,expenses:70000,profit:null});
    expect(buildProjectEconomy({project:row,projectBudgetSpent:()=>({total:70000})}))
      .toMatchObject({marginClosed:null,marginClosedPct:null});
  });

test('a confirmed zero is known, an unknown project leaves portfolio profit unknown', () => {
  expect(projectProfit(confirmed(0),70000)).toBe(-70000);
  expect(projectProfit(confirmed(95000.01),70000)).toBe(25000.01);
  expect(portfolioTotals([confirmed(95000),{...project,id:9}],[],categories))
    .toMatchObject({closed:160000,expenses:140000,profit:null});
});

test('summary retains performer totals separately and project economics never labels them customer revenue', () => {
  const view = render(<AccountingSummaryPanel C={{}} isLeadership projects={[project]} invoices={[]}
    projectPayments={[]} expByCategory={categories}/>);
  expect(screen.getByText('По актам исполнителей').parentElement).toHaveTextContent('80 000,00 ₽');
  expect(screen.getByText('Чистая прибыль').parentElement).toHaveTextContent(/Нужна сверка/);
  view.unmount();
  const economy = buildProjectEconomy({project,projectBudgetSpent:()=>({total:70000,works:70000})});
  render(<ProjectEconomyPanel C={{}} project={project} economy={economy}/>);
  expect(screen.queryByText('80 000,00 ₽')).toBeNull();
  expect(screen.queryByText('10 000,00 ₽')).toBeNull();
  expect(screen.getAllByText(/Нужна сверка/).length).toBeGreaterThan(0);
});
