import {createProjectDashboardRuntime} from '../features/dashboard/projectDashboardRuntime';
import {projectExpenseCategories, projectBudgetSpentSummary, portfolioTotals} from './projectEconomyUtils';

const project = {id:8, companyId:7, name:'Цех', estimateSummary:{source:'confirmed',done:120000}, signedActSummary:{total:50000}};
const owner = {projectId:8, companyId:7};
const item = {...owner, id:11, doneQuantity:2, priceBrigade:25000, priceSmeta:90000, estimateItemKey:'1:2:3'};
const work = {...owner, id:23, status:'Подтверждено', executionTotal:30000, customerTotal:120000};
const costs = (workJournal, extra={}) => projectExpenseCategories({project, workJournal, allBrigadeItems:[item], ...extra});

test('FIN-03: independent registry and journal work reach both project and portfolio totals', () => {
  const categories = costs([work]);
  expect(categories.works).toBe(80000);
  expect(projectBudgetSpentSummary(project,categories).total).toBe(80000);
  expect(portfolioTotals([project],[],()=>categories)).toMatchObject({expenses:80000,profit:40000});
});

test.each([{contractItemId:11}, {contract_item_id:'11'}, {estimate_item_key:'1:2:3'}])(
  'FIN-03: several confirmations of the same line count once %j', link => {
    expect(costs([{...work,...link},{...work,...link,id:24,executionTotal:20000}]).works).toBe(50000);
  });

test('an explicit different contract line takes priority over the same estimate key', () => {
  expect(costs([{...work,contractItemId:12,estimateItemKey:item.estimateItemKey}]).works).toBe(80000);
});

test('a linked line does not absorb unrelated salary, piecework or another brigade line', () => {
  const categories = costs([{...work,contractItemId:11,executionTotal:50000,estimateItemKey:item.estimateItemKey}],{
    allBrigadeItems:[item,{...item,id:12,doneQuantity:1,priceBrigade:5000}],
    staff:[owner], calcSalary:()=>1000.01, piecework:[{...owner,total:2000.02}],
  });
  expect(categories.works).toBe(58000.03);
});

test('draft, other project and other company cannot replace confirmed costs', () => {
  const linked = {...work,contractItemId:11,executionTotal:90000};
  expect(costs([{...linked,status:'На проверке'},{...linked,companyId:1},{...linked,projectId:12}]).works).toBe(50000);
});

test('a customer value without execution cost cannot erase the brigade cost', () => {
  expect(costs([{...work,contractItemId:11,executionTotal:null,total:120000}]).works).toBe(50000);
});

test('partial confirmation keeps the line total and adds the unrelated work', () => {
  expect(costs([{...work,contractItemId:11},{...work,id:24,contractItemId:12}]).works).toBe(80000);
});

test('confirmation beyond registry volume applies only to its own line', () => {
  expect(costs([{...work,contractItemId:11,executionTotal:55000}],{
    allBrigadeItems:[item,{...item,id:12,priceBrigade:5000}],
  }).works).toBe(65000);
});

test('dashboard accepts a registry project name and a journal project id after loading', () => {
  const runtime = createProjectDashboardRuntime({
    allBrigadeItems:[{...item,projectId:undefined,projectName:'Цех',contractId:5}],
    workJournal:[work],
  });
  expect(runtime.projectBudgetSpent(project).works).toBe(80000);
  expect(runtime.projectEconomy(project).marginClosed).toBe(40000);
});
