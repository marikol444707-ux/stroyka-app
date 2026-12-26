import { render, screen } from '@testing-library/react';
import AccountingSummaryPanel from './AccountingSummaryPanel';
import { projectExpenseCategories } from '../utils/projectEconomyUtils';

const site = { id: 8, name: 'Цех', companyId: 4, estimateSummary: {source: 'confirmed', done: 400000} };
const office = { id: 31, companyId: 4, projectId: null, project: '', amount: 25000, source: 'manual' };
const amount = label => screen.getByText(label).parentElement.querySelector('b').textContent;

function show(manualExpenses, props = {}) {
  return render(<AccountingSummaryPanel C={{}} card={{}} selectedCompanyId={4} isLeadership
    invoices={[]} projects={[site]} manualExpenses={manualExpenses}
    expByCategory={project => ({
      ...projectExpenseCategories({project, manualExpenses}), works: 300000,
    })} {...props}/>);
}

test('FIN-09: company costs and profit include the office exactly once', () => {
  show([office]);
  expect(amount('Всего расходов')).toBe('325 000,00 ₽');
  expect(amount('Чистая прибыль')).toBe('75 000,00 ₽');
  expect(amount('Расходы по объектам')).toBe('300 000,00 ₽');
  expect(amount('Результат объектов')).toBe('100 000,00 ₽');
  expect(amount('Расходы без объекта')).toBe('25 000,00 ₽');
  expect(amount('Прямые расходы объектов')).toBe('0,00 ₽');
});

test('same amount is not the same expense, project rows already belong to their project', () => {
  show([office, {...office, id:32}, {...office, id:33, projectId:8, amount:10.05},
    {...office, id:34, project:'Цех', amount:20.10}, {...office, id:35, projectId:9},
    {...office, id:36, project:'Архив'}, {...office, id:37, status:'Отклонено'},
    {...office, id:38, status:'Черновик'}, {...office, companyId:5, id:39}],
    {projects:[site,{...site,id:9,name:'Архив',archived:true},{...site,id:10,companyId:5}]});
  expect(amount('Расходы без объекта')).toBe('50 000,00 ₽');
  expect(amount('Прямые расходы объектов')).toBe('30,15 ₽');
  expect(amount('Всего расходов')).toBe('350 030,15 ₽');
  expect(amount('Чистая прибыль')).toBe('49 969,85 ₽');
});

test('an unassigned receipt is counted once on reimbursement, not while pending or linked elsewhere', () => {
  const mirror = {...office, source:'own_expense', ownExpenseId:15, category:'personal_no_project'};
  const own = {id:15, companyId:4, status:'Возмещено', amount:25000};
  show([mirror, {...mirror}, {...mirror, id:32, ownExpenseId:16}, {...mirror,id:33,ownExpenseId:17}],
    {ownExpenses:[own,{...own,id:16,status:'Ожидает'},{...own,id:17,linkedExpenseId:40}]});
  expect(amount('Расходы без объекта')).toBe('25 000,00 ₽');
  expect(amount('Чистая прибыль')).toBe('75 000,00 ₽');
});

test('a missing revenue amount prevents both profit figures, not an expense total', () => {
  show([office], {projects:[{...site,estimateSummary:null}]});
  expect(amount('Всего расходов')).toBe('325 000,00 ₽');
  expect(amount('Результат объектов')).toMatch(/Нужна сверка/);
  expect(amount('Чистая прибыль')).toMatch(/Нужна сверка/);
});

test('office costs can produce a loss without active projects', () => {
  show([office], {projects:[],isLeadership:false,showCompanyResult:true});
  expect(amount('Чистая прибыль')).toBe('-25 000,00 ₽');
  expect(amount('Результат объектов')).toBe('0,00 ₽');
});

test('restricted summary does not expose the company result or overhead', () => {
  show([office], {canSeeProfit:false});
  expect(amount('Доступные расходы')).toBe('300 000,00 ₽');
  expect(screen.queryByText('Чистая прибыль')).toBeNull();
  expect(screen.queryByText('Результат объектов')).toBeNull();
  expect(screen.queryByText('Расходы без объекта')).toBeNull();
  expect(screen.queryByText('25 000,00 ₽')).toBeNull();
});

test('confirmed zero and negative results retain kopecks, including repeat pages', () => {
  const entry = {...office, amount:25.15};
  show([entry, entry, {...entry,id:32,amount:0.1}], {
    projects:[{...site,estimateSummary:{source:'confirmed',done:0}}],
  });
  expect(amount('Расходы без объекта')).toBe('25,25 ₽');
  expect(amount('Результат объектов')).toBe('-300 000,00 ₽');
  expect(amount('Чистая прибыль')).toBe('-300 025,25 ₽');
});

test('a receipt with the same local id in another company does not confirm this mirror', () => {
  show([{...office,source:'own_expense',ownExpenseId:5}], {
    ownExpenses:[{id:5,companyId:6,amount:25000,status:'Возмещено'}],
  });
  expect(amount('Расходы без объекта')).toBe('0,00 ₽');
  expect(amount('Чистая прибыль')).toBe('100 000,00 ₽');
});
