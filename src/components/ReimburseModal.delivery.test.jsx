import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import ReimburseModal from './ReimburseModal';
import {projectExpenseCategories, projectBudgetSpentSummary} from '../utils/projectEconomyUtils';

jest.mock('../utils/actionDialogs', () => ({confirmAction: async () => true}));

const scope = {companyId:7,projectId:41};
const receipt = {...scope,id:9,status:'Ожидает',amount:3000,description:'Доставка',projectName:'Цех'};
const expense = {...scope,id:15,amount:3000,category:'delivery',source:'manual',project:'Цех',
  note:'Доставка труб',date:'2026-12-06'};
const view = (rows, extra={}) => <ReimburseModal showReimburseModal C={{}} roleLabels={{}} expenseCategories={[]}
  ownExpenses={[receipt]} manualExpenses={rows} API="" loadAll={jest.fn()} {...extra}/>;
const approve = () => screen.getByRole('button',{name:'Возместить'});
const choose = value => fireEvent.change(screen.getByLabelText('Связь для траты 9'),{target:{value}});
const original = global.fetch;
beforeEach(()=>{
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({ok:true})});
});
afterEach(()=>{global.fetch=original; jest.restoreAllMocks();});

test.each([['expense:15',3000],['separate',6000]])('FIN-02: verify original before choosing %s', async (choice,cost)=>{
  render(view([expense]));
  expect(approve()).toBeDisabled();
  fireEvent.click(approve());
  expect(global.fetch).not.toHaveBeenCalled();
  choose(choice);
  if (choice==='expense:15') expect(screen.getByText(/Оригинал расхода №15/)).toHaveTextContent('2026-12-06');
  fireEvent.click(approve());
  await waitFor(()=>expect(global.fetch).toHaveBeenCalledTimes(1));
  const payload=JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(payload).toEqual(choice==='separate'?{status:'Возмещено'}:{status:'Возмещено',linkedExpenseId:15});

  const project={companyId:7,id:41,name:'Цех'};
  const mirror={...expense,id:16,source:'own_expense',ownExpenseId:9};
  const categories=projectExpenseCategories({project,manualExpenses:[expense,mirror],
    projectPayments:[{...scope,id:17,amount:-3000,ownExpenseId:9,expenseId:payload.linkedExpenseId ?? 16}]});
  expect(projectBudgetSpentSummary(project,categories).total).toBe(cost);
});

test('only real originals in this company and project are offered, without amount-only matches',()=>{
  render(view([expense,...[{companyId:9},{companyId:null},{projectId:42},{projectId:null},
    {own_expense_id:9},{source:'own_expense'},{amount:3000.01},{status:'Аннулирована'}]
    .map((change,i)=>({...expense,id:30+i,...change}))]));
  expect(screen.getAllByRole('option',{name:/Расход №/})).toHaveLength(1);
  expect(approve()).toBeDisabled();
});

test('a changed selection needs another decision and the original photo can be compared',()=>{
  const onOpen = jest.fn();
  const page=render(view([{...expense,photoUrl:'synthetic.png'}],{setShowPhotoModal:onOpen}));
  choose('expense:15');
  fireEvent.click(screen.getByAltText('Фото чека'));
  expect(onOpen).toHaveBeenCalledWith('synthetic.png');
  page.rerender(view([{...expense,projectId:42}]));
  expect(screen.queryByText(/Оригинал расхода/)).toBeNull();
  expect(approve()).toBeDisabled();
  expect(global.fetch).not.toHaveBeenCalled();
});

test('the saved direct link is preserved even when another delivery costs the same', async()=>{
  render(view([expense,{...expense,id:16}],{ownExpenses:[{...receipt,linkedExpenseId:15}]}));
  fireEvent.click(approve());
  await waitFor(()=>expect(global.fetch).toHaveBeenCalledTimes(1));
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({status:'Возмещено'});
});
