import { fireEvent } from '@testing-library/react';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import AccountingDocumentsPanel from './AccountingDocumentsPanel';

function show(payments) {
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject="Объект" projects={[{ id: 1, companyId: 2, name: 'Объект' }]}
    projectPayments={payments.map(row => ({ ...row, projectName: 'Объект' }))}
    projectPlanDone={() => ({ done: 0 })} badge={() => null}
    materialControlSummaryForProject={() => ({ outsideRows: [], stockMismatchRows: [], toBuyRows: [] })} />);
}

test.each(['Аванс', 'Оплата счёта', 'Оплата бригаде'])('document cost nets ledger reversal: %s', note => {
  show([{ sourceKind: 'supplier_payment_ledger', operationKind: 'payment', amount: 100, note },
    { sourceKind: 'supplier_payment_ledger', operationKind: 'reversal', amount: -100, note }]);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^0,00 ₽$/);
});

test('document cost counts a linked wagon delivery once', () => {
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject="Объект" projects={[{ id: 127, companyId: 2, name: 'Объект' }]}
    projectPlanDone={() => ({ done: 0 })} badge={() => null}
    materialControlSummaryForProject={() => ({ outsideRows: [], stockMismatchRows: [], toBuyRows: [] })}
    ownExpenses={[{ projectName: 'Объект', amount: 15000, status: 'Возмещено' }]}
    manualExpenses={[
      { id: 15, project: 'Объект', amount: 15000, source: 'manual' },
      { id: 16, project: 'Объект', amount: 15000, source: 'own_expense', ownExpenseId: 4 },
    ]}
    projectPayments={[{
      projectName: 'Объект', amount: -15000, expenseId: 15, ownExpenseId: 4,
      note: 'Возмещение «Доставка вагона.» — Директор',
    }]} />);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^15 000,00 ₽$/);
});

test('object fact keeps one wagon delivery when the stored name differs from the card', () => {
  const project = { id: 127, companyId: 2, name: 'Анатолий фасад остров мира', budget: 3960000 };
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject={project.name} projects={[project]}
    projectPlanDone={() => ({ done: 0 })} badge={() => null}
    materialControlSummaryForProject={() => ({ outsideRows: [], stockMismatchRows: [], toBuyRows: [], planSum: 0 })}
    ownExpenses={[{
      companyId: 2, projectId: 127, projectName: 'Анатолий фасад остров мира ',
      amount: 15000, status: 'Возмещено', employeeName: 'Директор', description: 'Доставка вагона.',
    }]}
    manualExpenses={[
      { id: 15, companyId: 2, projectId: 127, project: 'Анатолий фасад остров мира ',
        amount: 15000, category: 'delivery', note: 'Доставка лесов и вагона', source: 'manual', addedBy: 'Директор' },
      { id: 16, companyId: 2, projectId: 127, project: 'Анатолий фасад остров мира ',
        amount: 15000, source: 'own_expense', ownExpenseId: 4 },
    ]}
    projectPayments={[{
      companyId: 2, projectName: project.name, amount: -15000, expenseId: 15, ownExpenseId: 4,
      note: 'Возмещение «Доставка вагона.» — Директор', date: '2026-12-07',
    }]} />);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^15 000,00 ₽$/);
  expect(screen.getByText(/прямые расходы \(15 000,00 ₽\)/)).toBeInTheDocument();
  expect(screen.getByText(/платежный журнал \(0,00 ₽\)/)).toBeInTheDocument();
  expect(screen.getByText(/возмещения \(15 000,00 ₽\)/)).toBeInTheDocument();
});

test('document cost preserves legacy brigade and act expenses', () => {
  show([{ amount: 20, note: 'Оплата бригаде' }, { amount: 30, note: 'Выплата исполнителю по акту' }]);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^50,00 ₽$/);
});

test('в документах без подтверждённого выполнения акт исполнителя не создаёт прибыль', () => {
  const project = {id: 7, companyId: 2, name:'Секция', signedActSummary:{count:1,total:333.33}, estimateSummary:{budget:833.33}};
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject="Секция" projects={[project]} expByCategory={() => ({works:333.33})}
    projectPayments={[{projectId:7,companyId:2,amount:1500},{projectId:8,companyId:3,amount:333.33}]}
    projectPaymentInAmount={p=>p.amount} projectPlanDone={()=>({done:0})} badge={() => null}
    materialControlSummaryForProject={() => ({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})} />);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent('333,33 ₽');
  expect(screen.getByText('Прибыль').parentElement.querySelector('b')).toHaveTextContent(/Нужна сверка/);
  expect(screen.getByText('Бюджет (договор)').parentElement.querySelector('b')).toHaveTextContent('833,33 ₽');
});

test('daily proof is distinct from the paid act for the same work', () => {
  const row = {companyId:2, project:'Секция', masterName:'Бригадир', totalAmount:800};
  const preview = jest.fn();
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject="Секция" projects={[{id:7, name:'Секция', companyId:2}]}
    projectPlanDone={()=>({done:0})} badge={()=>null} buildActContent={a=>a.id} showPreview={preview}
    interimActs={[{...row,id:1,sourceType:'daily_work'}, {...row,id:2,status:'Оплачен'},
      {...row,companyId:3,id:3,sourceType:'daily_work'}]}
    materialControlSummaryForProject={()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})} />);
  expect(screen.getByText(/Оплата по отдельному акту/)).toBeVisible();
  expect(screen.getByText('Оплачен')).toBeVisible();
  expect(screen.queryByText(/№3/)).toBeNull();
  screen.getByRole('button',{name:'Дневной отчёт №1'}).click();
  expect(preview).toHaveBeenCalledWith(1,'Дневной отчёт');
  screen.getByRole('button',{name:'Акт №2'}).click();
  expect(preview).toHaveBeenCalledWith(2,'Акт');
});

test.each([
  ['summary only', [{sectionsLoaded:false, sections:[]}], false],
  ['missing', [], false],
  ['two active versions', [{},{}], false],
  ['wrong company', [{companyId:3}], false],
  ['unambiguous plan', [{}], true],
])('plan, exceptions and invoice confirmation require complete source data (%s)', (_, entries, visible) => {
  const project = {companyId:2,id:7,name:'Секция'};
  const plan = {companyId:2,projectId:7,projectName:project.name,status:'Активная',
    sectionsLoaded:true,sections:[{items:[]}]};
  const invoice = {id:1,companyId:2,project:project.name,number:'СВОЯ',amount:120};
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject={project.name} projects={[project]} estimatesList={entries.map(e=>({...plan,...e}))}
    invoices={[invoice,{...invoice,id:2,companyId:3,number:'ЧУЖАЯ'},{...invoice,id:3,projectId:9,number:'ДРУГАЯ'}]}
    projectPlanDone={()=>({done:0})} badge={()=>({})}
    warehouseInvoiceEstimateControl={()=>[{name:'Лист',severity:'success',status:'Подтверждено'}]}
    materialControlSummaryForProject={()=>({outsideRows:[{}],stockMismatchRows:[],toBuyRows:[],planSum:560,suppliedSum:120})} />);
  const value = label => screen.getByText(label).parentElement.querySelector('b');
  expect(value('План материалов')).toHaveTextContent(visible ? '560,00 ₽' : '—');
  expect(value('Вне сметы/расх.')).toHaveTextContent(visible ? '1' : '—');
  expect(value('Получено/накладные')).toHaveTextContent('120,00 ₽');
  expect(screen.getByText(/№ СВОЯ/)).toBeVisible();
  expect(screen.queryByText(/ЧУЖАЯ|ДРУГАЯ/)).toBeNull();
  expect(Boolean(screen.queryByText('подтверждено сметой'))).toBe(visible);
  expect(Boolean(screen.queryByText('Сверка недоступна'))).toBe(!visible);
});

test('object accounting loads summary estimate rows before showing the plan', async () => {
  const project = {companyId:2,id:7,name:'Кисловодск'};
  const summary = {id:11,companyId:2,projectId:7,projectName:project.name,status:'Активная',
    smetaType:'Заказчик',sectionsLoaded:false,sections:[]};
  const loadEstimateDetails = jest.fn(async () => [{...summary, sectionsLoaded:true, sections:[{items:[{name:'Кабель'}]}]}]);
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject={project.name} projects={[project]} estimatesList={[summary]}
    loadEstimateDetails={loadEstimateDetails}
    projectPlanDone={()=>({done:0})} badge={()=>({})}
    materialControlSummaryForProject={()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[],planSum:587})} />);
  expect(loadEstimateDetails).toHaveBeenCalled();
  expect(loadEstimateDetails.mock.calls[0][0][0].id).toBe(11);
});


test('М-2 opens material draft and passes chosen material rows, switching project closes draft', async () => {
  const project={id:7,companyId:2,name:'Секция'};
  const other={id:8,companyId:2,name:'Этаж'};
  const supplier={id:1,companyId:2,name:'Поставка'};
  const build=jest.fn(()=>'<p>М-2</p>');
  const preview=jest.fn();
  const props={C:{},card:{},btnO:{},btnG:{},btnB:{},projects:[project,other],
    projectPlanDone:()=>({done:0}),badge:()=>null,
    materialControlSummaryForProject:()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]}),
    suppliers:[supplier],staff:[{id:2,companyId:2,name:'Кладовщик'}],
    buildM2Content:build,showPreview:preview};
  const profile={companyId:2,fullName:'ООО Учебное',inn:'1234567890'};
  const oldFetch=global.fetch;
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>profile}));
  try {
  const view=render(<AccountingDocumentsPanel {...props} accountingDocProject={project.name}/>);
  fireEvent.click(screen.getByRole('button',{name:/М-2.*Доверенность/}));
  for(const [label,value] of [['Поставщик М-2','1'],['Сотрудник М-2','2'],
    ['Паспорт получателя М-2','0000 000000'],['Наименование 1','Кирпич'],
    ['Ед. изм. 1','шт'],['Количество 1','3']]) {
    fireEvent.change(screen.getByLabelText(label),{target:{value}});
  }
  fireEvent.click(screen.getByRole('button',{name:'Предпросмотр М-2'}));
  await waitFor(()=>expect(build).toHaveBeenCalledWith(supplier,[{name:'Кирпич',unit:'шт',quantity:'3',qtyText:'три'}],
    'Секция','Кладовщик','0000 000000',profile));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/company-requisites'),
    expect.objectContaining({headers:{'X-Company-Mode':'company','X-Company-Id':'2'},cache:'no-store'}));
  expect(preview).toHaveBeenCalledWith('<p>М-2</p>','М-2 Доверенность');
  fireEvent.click(screen.getByRole('button',{name:/М-2.*Доверенность/}));
  view.rerender(<AccountingDocumentsPanel {...props} accountingDocProject={other.name}/>);
  expect(screen.queryByRole('region',{name:'Черновик доверенности М-2'})).not.toBeInTheDocument();
  }finally{global.fetch=oldFetch;}
});

test('customer sales draft is only available in the explicitly selected finance company and resets on project change',()=>{
  const base={C:{},card:{},btnB:{},accountingDocProject:'Объект',projectPlanDone:()=>({done:0}),
    materialControlSummaryForProject:()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]}),badge:()=>null};
  const view=(id,company)=> <AccountingDocumentsPanel {...base} vatCompanyId={company} vatScope={String(company)}
    projects={[{id,companyId:2,name:'Объект'}]}/>;
  const oldFetch=global.fetch;
  global.fetch=jest.fn(()=>new Promise(()=>{}));
  try{
    const {rerender}=render(view(1,null));
    expect(screen.queryByRole('button',{name:'Счёт / акт / накладная заказчику'})).not.toBeInTheDocument();
    rerender(view(1,3));
    expect(screen.queryByRole('button',{name:'Счёт / акт / накладная заказчику'})).not.toBeInTheDocument();
    rerender(view(1,2));
    fireEvent.click(screen.getByRole('button',{name:'Счёт / акт / накладная заказчику'}));
    expect(screen.getByRole('region',{name:'Черновик расчётного документа'})).toBeInTheDocument();
    const signal=global.fetch.mock.calls[0][1].signal;
    rerender(view(2,2));
    expect(signal.aborted).toBe(true);
    expect(screen.queryByRole('region',{name:'Черновик расчётного документа'})).not.toBeInTheDocument();
  }finally{global.fetch=oldFetch;}
});

test.each([2,3])('M-29 uses the loaded profile only for the selected company (%s)',async profileOwner=>{
  const project={id:7,companyId:2,name:'Секция'};
  const profile={companyId:profileOwner,fullName:'ООО Учебное',inn:'1234567890'};
  const journal=[{companyId:2,projectId:7}];
  const build=jest.fn(()=>'<p>М-29</p>'),preview=jest.fn();
  const oldFetch=global.fetch;
  global.fetch=jest.fn(async url=>({ok:true,json:async()=>url.includes('company-requisites')?profile:journal}));
  try{
    render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
      accountingDocProject={project.name} projects={[project]} projectPlanDone={()=>({done:0})}
      materialControlSummaryForProject={()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})}
      badge={()=>null} showPreview={preview} buildM29Content={build}/>);
    fireEvent.click(screen.getByRole('button',{name:/М-29.*Расход материалов/}));
    await waitFor(()=>expect(preview).toHaveBeenCalledTimes(profileOwner===2?1:0));
    await waitFor(()=>expect(screen.queryByRole('alert')?.textContent?.includes('Печать М-29 недоступна')||false).toBe(profileOwner!==2));
    expect(build.mock.calls).toEqual(profileOwner===2?[[project,expect.any(String),expect.any(String),journal,profile]]:[]);
    for(const [,o] of global.fetch.mock.calls) expect(o.headers).toEqual({'X-Company-Mode':'company','X-Company-Id':'2'});
  }finally{global.fetch=oldFetch;}
});


test('accounting KS buttons open signed originals and keep a separate draft action',async()=>{
  const project={id:7,companyId:2,name:'Объект'};
  const other={id:8,companyId:2,name:'Другой объект'};
  const showStatement=jest.fn();
  const base={C:{},card:{},btnB:{},btnO:{},projects:[project,other],projectPlanDone:()=>({done:0}),
    materialControlSummaryForProject:()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]}),badge:()=>null,
    statementCompanyId:2,vatScope:'2/бухгалтер/9',fileSrc:url=>'/api'+url,showStatement};
  const oldFetch=global.fetch;
  global.fetch=jest.fn(()=>new Promise(()=>{}));
  try{
    const view=render(<AccountingDocumentsPanel {...base} accountingDocProject={project.name}/>);
    fireEvent.click(screen.getByRole('button',{name:/КС-2.*Подписанные акты/}));
    expect(screen.getByRole('region',{name:'Подписанные КС-2'})).toBeInTheDocument();
    expect(showStatement).not.toHaveBeenCalled();
    const signal=fetch.mock.calls[0][1].signal;
    fireEvent.click(screen.getByRole('button',{name:'Черновик КС-2 для заказчика'}));
    expect(showStatement).toHaveBeenCalledWith('КС-2',project,expect.any(Object));
    view.rerender(<AccountingDocumentsPanel {...base} accountingDocProject={other.name}/>);
    expect(signal.aborted).toBe(true);
    expect(screen.queryByRole('region',{name:'Подписанные КС-2'})).not.toBeInTheDocument();
    view.rerender(<AccountingDocumentsPanel {...base} statementCompanyId={3} accountingDocProject={other.name}/>);
    expect(screen.getByRole('button',{name:/КС-2.*Подписанные акты/})).toBeDisabled();
  }finally{global.fetch=oldFetch;}
});

test.each(['ok','wrong-company','wrong-profile','unavailable'])('М-8 loads scoped issues and the current profile on cold accounting (%s)', async mode=>{
  const project={id:7,companyId:2,name:'Секция'};
  const profile={companyId:mode==='wrong-profile'?3:2,fullName:'ООО Учебное',inn:'1234567890'};
  const rows=[{companyId:mode==='wrong-company'?3:2,projectId:7,materialName:'Краска',transferDate:'2026-02-02'}];
  const build=jest.fn(()=>'<p>М-8</p>'),preview=jest.fn();
  const oldFetch=global.fetch;
  global.fetch=jest.fn(async url=>({ok:mode!=='unavailable'||url.includes('company-requisites'),
    json:async()=>url.includes('company-requisites')?profile:rows}));
  try {
    render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
      accountingDocProject={project.name} projects={[project]} projectPlanDone={()=>({done:0})}
      materialControlSummaryForProject={()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})}
      badge={()=>null} showPreview={preview} buildM8Content={build}/>);
    fireEvent.change(screen.getByLabelText('Месяц отчёта М-29 и М-8'),{target:{value:'2026-02'}});
    fireEvent.click(screen.getByRole('button',{name:/М-8.*Лимитно-заборная/}));
    if(mode==='ok'){
      await waitFor(()=>expect(preview).toHaveBeenCalledTimes(1));
      expect(build).toHaveBeenCalledWith(project,'','2026-02-01','2026-02-28',rows,profile);
    }else{
      await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('Печать М-8 недоступна'));
      expect(build).not.toHaveBeenCalled();
      expect(preview).not.toHaveBeenCalled();
    }
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/material-transfers$/),expect.objectContaining({cache:'no-store'}));
    for(const [,o] of fetch.mock.calls) expect(o.headers).toEqual({'X-Company-Mode':'company','X-Company-Id':'2'});
  }finally{global.fetch=oldFetch;}
});

test('М-8 discards old request when selected month changes',async()=>{
  const project={id:7,companyId:2,name:'Секция'};
  const profile={companyId:2,fullName:'ООО Учебное',inn:'1234567890'};
  let complete;
  const oldFetch=global.fetch;
  global.fetch=jest.fn(url=>url.includes('company-requisites')?Promise.resolve({ok:true,json:async()=>profile}):
    new Promise(resolve=>{complete=resolve;}));
  const preview=jest.fn(),build=jest.fn();
  try{
    render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
      accountingDocProject={project.name} projects={[project]} projectPlanDone={()=>({done:0})}
      materialControlSummaryForProject={()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})}
      badge={()=>null} showPreview={preview} buildM8Content={build}/>);
    fireEvent.click(screen.getByRole('button',{name:/М-8.*Лимитно-заборная/}));
    const signal=fetch.mock.calls[0][1].signal;
    fireEvent.change(screen.getByLabelText('Месяц отчёта М-29 и М-8'),{target:{value:'2025-02'}});
    expect(signal.aborted).toBe(true);
    complete({ok:true,json:async()=>[]});
    await waitFor(()=>expect(screen.getByRole('button',{name:/М-8.*Лимитно-заборная/})).not.toBeDisabled());
    expect(preview).not.toHaveBeenCalled();
  }finally{global.fetch=oldFetch;}
});
