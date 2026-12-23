import React from 'react';
import {render,screen,fireEvent,waitFor,act} from '@testing-library/react';
import ActionDialogHost from './common/ActionDialogHost';
import AccountingSalaryPanel from './AccountingSalaryPanel';

const props={C:{},card:{},inp:{},salaryEdits:{},payrollExtras:{},piecework:[],listSearch:'',matchSearch:()=>true,
  staff:[{id:100,companyId:4,name:'Иван',salary:10000,payType:'Оклад',employmentType:'Штат'}],
  tools:[{id:1,companyId:4,masterId:100,masterName:'Иван',cost:1000,issueType:'В счёт зарплаты'}]};

test('catalog cost cannot become a new deduction in each salary month',()=>{
  const paySalary=jest.fn();const view=render(<AccountingSalaryPanel {...props} salaryMonth="2026-10" paySalary={paySalary}/>);
  const hold = () => screen.getByText('Иван').closest('tr').querySelectorAll('td')[5].textContent;
  expect(hold()).not.toContain('(инстр.)');
  view.rerender(<AccountingSalaryPanel {...props} salaryMonth="2026-11" paySalary={paySalary}/>);
  expect(hold()).not.toContain('(инстр.)');
  expect(screen.getByRole('button',{name:'Выплатить',exact:true})).toBeDisabled();
});

test('confirmed deduction reduces net by exactly its amount and stale month responses are ignored',async()=>{
  let finishOld;
  global.fetch=jest.fn().mockImplementationOnce(()=>new Promise(r=>{finishOld=r;})).mockResolvedValue({ok:true,json:async()=>({companyId:4,month:'2026-11',rows:[{staffId:100,amount:1000,state:'new'}]})});
  const pay=jest.fn();const extra={companyContext:{mode:'company',selectedCompanyId:4},paySalary:pay};
  const view=render(<AccountingSalaryPanel {...props} {...extra} salaryMonth="2026-10"/>);
  view.rerender(<AccountingSalaryPanel {...props} {...extra} salaryMonth="2026-11"/>);
  await waitFor(()=>expect(screen.getByRole('button',{name:'Выплатить',exact:true})).toBeEnabled());
  await act(async()=>finishOld({ok:true,json:async()=>({companyId:4,month:'2026-10',rows:[{staffId:100,amount:9999,state:'old'}]})}));
  await act(async () => fireEvent.click(screen.getByRole('button',{name:'Выплатить',exact:true})));
  expect(pay).toHaveBeenCalledWith(expect.objectContaining({net:7700,accrued:10000,ndfl:1300,toolHold:1000,expectedToolState:'new'}),'2026-11');
});

test('непроверенные премии не превращаются в нули',()=>{
  render(<AccountingSalaryPanel {...props} salaryMonth="2026-12" salaryEdits={null}/>);
  expect(screen.queryByText('Выплатить')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('премиях и удержаниях');
});

test('конфликт премии сохраняет сумму для сверки и не допускает выплату по старым данным',async()=>{
  const save=jest.fn().mockResolvedValue(false);
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({companyId:4,month:'2026-12',rows:[{staffId:100,amount:0,state:'new'}]})});
  render(<AccountingSalaryPanel {...props} salaryMonth="2026-12" companyContext={{mode:'company',selectedCompanyId:4}}
    salaryEdits={{'2026-12':{100:{bonus:135,bonusRevision:2}}}} setSalaryEdit={save}/>);
  const pay=screen.getByRole('button',{name:'Выплатить'});
  await waitFor(()=>expect(pay).toBeEnabled());
  const input=screen.getByLabelText('Премия · Иван');
  fireEvent.change(input,{target:{value:'123,45'}});
  expect(pay).toBeDisabled();
  await act(async()=>fireEvent.blur(input));
  expect(save).toHaveBeenCalledWith('2026-12',100,'bonus',123.45,2);
  expect(input).toHaveValue('123,45');
  expect(pay).toBeDisabled();
});

test('прочие расходы проверяют рубли и копейки и не теряют ввод при конфликте версий', async () => {
  const save = jest.fn().mockResolvedValue(false);
  const panel = (items, revision) => <>
    <ActionDialogHost/>
    <AccountingSalaryPanel {...props} salaryMonth="2026-12" setPayrollExtra={save}
      payrollExtras={{'2026-12': {items, revision}}}/>
  </>;
  const view = render(panel([], 0));
  fireEvent.click(screen.getByText('Добавить'));
  const name = await screen.findByLabelText('Статья затрат');
  const amount = screen.getByLabelText('Сумма, ₽');
  fireEvent.change(name, {target: {value: ' Проезд '}});
  for (const value of ['ошибка', '0', '-1', '1,234', '2 6', '1e3']) {
    fireEvent.change(amount, {target: {value}});
    fireEvent.click(screen.getByText('Сохранить'));
    expect(await screen.findByText(/Введите сумму больше нуля/)).toBeInTheDocument();
  }
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(amount, {target: {value: '1 250,50'}});
  view.rerender(panel([{id: 55, name: 'Форма', amount: 300}], 1));
  fireEvent.click(screen.getByText('Сохранить'));
  expect(await screen.findByText(/Сверьте список/)).toBeInTheDocument();
  expect(save).toHaveBeenCalledWith('2026-12', [expect.objectContaining({name: 'Проезд', amount: 1250.5})], 0);
  expect(amount).toHaveValue('1 250,50');
  await act(async () => fireEvent.click(screen.getByText('Отмена')));
  expect(screen.getByText('Форма')).toBeInTheDocument();
});

test('удаление затрат требует подтверждения и сохраняет версию исходного списка', async () => {
  const save = jest.fn().mockResolvedValue(true);
  render(<><ActionDialogHost/><AccountingSalaryPanel {...props} salaryMonth="2026-12" setPayrollExtra={save}
    payrollExtras={{'2026-12': {items: [{id: 3, name: 'Проезд', amount: 420}], revision: 6}}}/></>);
  const remove = screen.getByLabelText('Удалить статью «Проезд»');
  fireEvent.click(remove);
  await act(async () => fireEvent.click(screen.getByText('Отмена')));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(remove);
  await act(async () => fireEvent.click(screen.getByText('Да')));
  expect(save).toHaveBeenCalledWith('2026-12', [], 6);
});
