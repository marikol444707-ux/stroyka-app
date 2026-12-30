import { createProjectDashboardRuntime } from '../features/dashboard/projectDashboardRuntime';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getQualityJournalRevision } from '../utils/qualityJournalEvents';
import { qualityJournalScopeKey } from '../utils/qualityJournalScope';
import SupervisorCabinetPage from './SupervisorCabinetPage';

const project = { id: 41, companyId: 3, name: 'Объект', status: 'В работе' };

function renderCabinet(extra = {}) {
  const refreshData = jest.fn(async () => {});
  render(
    <SupervisorCabinetPage
      C={{}}
      projects={[project]}
      user={{ id: 21, name: 'Инспектор', role: 'технадзор', companyId: 3, projectId: 41 }}
      companyContext={{ mode: 'company', selectedCompanyId: 3, companies: [{ companyId: 3, role: 'технадзор' }] }}
      listSearch=""
      matchSearch={() => true}
      computeNotifications={() => []}
      fmtMeasure={(quantity, unit) => `${quantity} ${unit}`}
      fileSrc={value => value}
      projectRealProgress={() => 0}
      projectPlanDone={() => ({ done: 0, plan: 0 })}
      checklists={[]}
      prescriptionsList={[{ id: 9, projectId: 41, projectName: 'Другое имя', violation: 'Открытый шов' }]}
      workJournal={[]}
      hiddenActs={[]}
      supervisorActs={[]}
      materialInspections={[]}
      refreshData={refreshData}
      setPrescriptionPhoto={jest.fn()}
      {...extra}
    />
  );
  return { refreshData };
}

test('a prescription for the assigned object stays in the list', () => {
  renderCabinet();
  expect(screen.getByText('Открытый шов')).toBeInTheDocument();
  expect(screen.queryByText('Предписаний нет')).not.toBeInTheDocument();
});

test('issuing a prescription stores the object id and reloads the list', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ id: 10, ok: true }) }));
  window.alert = jest.fn();
  const { refreshData } = renderCabinet();
  fireEvent.change(screen.getByRole('textbox', {name: 'Описание нарушения'}), {target: {value: 'Нет ограждения'}});
  fireEvent.change(screen.getByRole('combobox', {name: 'Приоритет'}), {target: {value: 'Важное'}});
  const deadline = screen.getByLabelText('Срок устранения');
  expect(deadline).toHaveAttribute('type', 'date');
  fireEvent.change(deadline, {target: {value: '2031-05-17'}});
  fireEvent.click(screen.getByRole('button', { name: /Выдать предписание/ }));
  await waitFor(() => expect(refreshData).toHaveBeenCalledWith('project-prescriptions'));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/prescriptions'), expect.objectContaining({
    method: 'POST',
    body: expect.stringContaining('"projectId":41'),
  }));
  expect(JSON.parse(fetch.mock.calls.find(([url]) => url.endsWith('/prescriptions'))[1].body))
    .toMatchObject({deadline: '2031-05-17', priority: 'Важное', violation: 'Нет ограждения'});
  expect(refreshData).toHaveBeenCalledWith('project-prescriptions');
});

test('only progress percentage, overdue in Moscow',()=>{
 jest.useFakeTimers().setSystemTime(new Date('2026-12-14T21:15:00Z'));
 try {
  renderCabinet({projects:[{...project,estimateSummary:{source:'confirmed',percent:5}}],
    prescriptionsList:['Открыто','Закрыто'].map((status,id)=>({id,projectId:41,status,deadline:'2026-12-14'}))});
  expect(screen.getAllByText(/Просрочено/)).toHaveLength(1);
  expect(screen.getByText(/Выполнено 5%/)).toBeInTheDocument();
  expect(screen.queryByText(/₽/)).toBeNull();
 } finally {jest.useRealTimers();}
});

test('site control issues prescriptions without money',()=>{
  renderCabinet({user:{id:21,role:'стройконтроль',companyId:3,projectId:41},
    companyContext:{mode:'company',selectedCompanyId:3,companies:[{companyId:3,role:'стройконтроль'}]}});
  expect(screen.getByRole('button',{name:/Выдать предписание/})).toBeInTheDocument();
  expect(screen.queryByText(/₽/)).toBeNull();
});

test.each([
  [{progress:5}, 'Выполнено 5% · Ручная оценка'],
  [{progress:5,estimateSummary:{source:'confirmed',percent:1}}, 'Выполнено 1% · По подтверждённым записям ЖПР'],
  [{progress:5,estimateSummary:{source:'unlinked',percent:null}}, 'Есть работы без связи со сметой'],
])('supervisor explains the progress source without disclosing sums %j', (row, label) => {
  renderCabinet({projects:[{...project,...row}]});
  expect(screen.getByText(t => t.includes(label))).toBeInTheDocument();
  expect(screen.queryByText(/₽/)).toBeNull();
});

test('first-screen links move focus and scroll to the existing working sections without creating records', () => {
  const { refreshData } = renderCabinet({
    prescriptionsList:[{id:9,projectId:41,violation:'Открытый шов',status:'На проверке',fixNotes:'Выполнено'}],
    setShowForm:jest.fn(),
  });
  const menu = screen.getByRole('navigation',{name:'Меню'});
  const links = [
    ['Работы','supervisor-works','Объект'],
    ['Журнал работ','supervisor-journal','Журнал работ'],
    ['Предписания','supervisor-remarks-list','Открытый шов'],
    ['Новое предписание','supervisor-remarks','Выдать предписание'],
    ['АОСР','supervisor-acts','АОСР'],
    ['Акты осмотра','supervisor-inspections','Мои акты осмотра'],
    ['Входной контроль','supervisor-materials','Входной контроль материалов'],
  ];
  expect(within(menu).getAllByRole('button')).toHaveLength(links.length);
  for (const [label,id,content] of links) {
    const button=within(menu).getByRole('button',{name:label});
    const section=document.getElementById(id);
    section.scrollIntoView=jest.fn();
    expect(button).toHaveAttribute('aria-controls',id);
    fireEvent.click(button);
    expect(section.scrollIntoView).toHaveBeenCalledWith({block:'start'});
    expect(section).toHaveFocus();
    expect(section).toHaveTextContent(content);
  }
  const list=document.getElementById('supervisor-remarks-list');
  expect(within(list).getByRole('button',{name:'Принять'})).toBeInTheDocument();
  expect(within(list).queryByRole('button',{name:/Выдать предписание/})).not.toBeInTheDocument();
  expect(screen.getAllByRole('button',{name:/Выдать предписание/})).toHaveLength(1);
  expect(screen.getByRole('button',{name:'Новый акт'})).toHaveAttribute('aria-expanded','false');
  menu.scrollIntoView=jest.fn();
  fireEvent.click(screen.getByRole('button',{name:'К меню'}));
  expect(menu.scrollIntoView).toHaveBeenCalledWith({block:'start'});
  expect(menu).toHaveFocus();
  expect(refreshData).not.toHaveBeenCalled();
});

test('without a confirmed object the role menu remains available but work links cannot be activated', () => {
  renderCabinet({projects:[]});
  const menu=screen.getByRole('navigation',{name:'Меню'});
  expect(within(menu).getAllByRole('button')).toHaveLength(7);
  within(menu).getAllByRole('button').forEach(button=>{
    expect(button).toBeDisabled();
    expect(button).not.toHaveAttribute('aria-controls');
    fireEvent.click(button);
  });
  expect(screen.getByRole('alert')).toHaveTextContent('Объект не подтвержден');
  expect(screen.queryByText(/На повторной проверке/)).toBeNull();
  expect(screen.queryByRole('button',{name:'Новый акт'})).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Выйти'})).toBeEnabled();
});

test.each([['Вернуть','В работе','Нужно повторное подтверждение'],['Принять','Закрыто','Повторная сдача проверена']])(
  'existing tech supervisor decision %s is still available from the remarks list', async (label,status,comment) => {
    const previousFetch=global.fetch;
    global.fetch=jest.fn(async()=>({ok:true,json:async()=>({ok:true})}));
    try {
      const {refreshData}=renderCabinet({
        prescriptionsList:[{id:9,projectId:41,violation:'Открытый шов',status:'На проверке',fixNotes:'Выполнено'}],
      });
      fireEvent.click(within(screen.getByRole('navigation',{name:'Меню'})).getByRole('button',{name:'Предписания'}));
      const list=within(document.getElementById('supervisor-remarks-list'));
      fireEvent.change(list.getByLabelText('Комментарий к устранению'),{target:{value:comment}});
      fireEvent.click(list.getByRole('button',{name:label}));
      await waitFor(()=>expect(refreshData).toHaveBeenCalledWith('project-prescriptions'));
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/prescriptions/9'),expect.objectContaining({
        method:'PUT',body:JSON.stringify({status,comment}),
      }));
    } finally {global.fetch=previousFetch;}
  },
);

test('навигация и списки относятся к назначенному объекту даже при совпадении названий', () => {
  const setEditingAct = jest.fn();
  const own = {id:5, company_id:3, project_id:41, projectName:'Старое имя', actNumber:'А5',workName:'Опоры'};
  renderCabinet({
    projects:[project,{...project,id:42}], setEditingAct,
    hiddenActs:[own,
      {id:6,projectId:42,companyId:3,projectName:'Объект',actNumber:'А6',workName:'Соседний'},
      {id:7,projectName:'Объект',actNumber:'А7',workName:'Неясно'},
      {id:8,projectId:41,companyId:4,projectName:'Объект',actNumber:'А8',workName:'Другая компания'}],
    prescriptionsList:[
      {id:1,projectId:41,companyId:3,status:'На проверке',violation:'Осмотр'},
      {id:2,projectId:41,companyId:4,status:'На проверке',violation:'Чужое замечание'}],
    workJournal:[{id:11,projectId:42,project:'Объект',status:'Подтверждено',description:'Соседняя работа',date:new Date().toISOString()}],
  });
  expect(screen.queryByText(/Соседний|Неясно|Другая компания|Чужое замечание|Соседняя работа/)).toBeNull();
  const day=screen.getByRole('region',{name:'Освидетельствование'});
  expect(within(day).getByText('На повторной проверке — 1')).toBeVisible();
  expect(within(day).getByRole('button',{name:'АОСР'})).toHaveTextContent('1');
  fireEvent.click(screen.getByText('А5 · Опоры'));
  expect(setEditingAct).toHaveBeenCalledWith(own);
});

test.each([
  [0.5, '2026-12-30', '0,5 шт · 30.12.2026'],
  [0.0001, '2028-02-29', '0,0001 шт · 29.02.2028'],
  [0, null, '0 шт'],
])('технадзор видит объём и дату АОСР без изменения исходной записи: %s', (quantity, workDate, label) => {
  const setEditingAct = jest.fn();
  const act = {id:5, companyId:3, projectId:41, actNumber:'А5', workName:'Опоры', quantity, unit:'шт', workDate};
  renderCabinet({hiddenActs:[act], setEditingAct});
  fireEvent.click(screen.getByText(label));
  expect(setEditingAct).toHaveBeenCalledWith(expect.objectContaining({id:5, quantity, workDate}));
});

test('старые акты доступны по единственному совпадению', () => {
  renderCabinet({hiddenActs:[{id:9,projectName:'Объект',workName:'Подготовка',actNumber:'А9'}]});
  expect(screen.getByText('А9 · Подготовка')).toBeVisible();
});

test('уведомления технадзора ведут к назначенным актам и предписаниям без открытия подписи', () => {
  const user = { id:21, name:'Инспектор', role:'технадзор', companyId:3, projectId:41, projectName:'Объект' };
  const row = {companyId:3,projectId:41,projectName:'Объект'};
  const data = {
    user, projects:[project,{...project,id:42}], setEditingAct:jest.fn(),
    hiddenActs:[
      {...row,id:1,projectName:'До переименования',actNumber:'А1',workName:'Сваи'},
      {...row,id:2,projectId:42,workName:'Другой объект'},
      {...row,id:3,signedSupervisor:'Подписано',workName:'Готовый акт'},
    ],
    prescriptionsList:[
      {...row,id:4,responsible:'Инспектор',status:'На проверке',violation:'Шов'},
      {...row,id:5,responsible:'Инспектор',companyId:4,status:'Открыто',violation:'Чужое предписание'},
    ],
  };
  const {computeNotifications} = createProjectDashboardRuntime(data);
  const {refreshData} = renderCabinet({...data,computeNotifications});
  const notes = within(screen.getByRole('region',{name:'Уведомления по объекту'}));
  expect(notes.getAllByRole('button')).toHaveLength(2);
  expect(notes.queryByText(/Другой объект|Чужое предписание|Готовый акт/)).toBeNull();
  for (const [name,id] of [[/Сваи/,'supervisor-acts'],[/Шов/,'supervisor-remarks-list']]) {
    const trigger = notes.getByRole('button',{name});
    fireEvent.click(trigger);
    expect(document.getElementById(id)).toHaveFocus();
    fireEvent.click(screen.getByRole('button',{name:'К уведомлению'}));
    expect(trigger).toHaveFocus();
  }
  expect(data.setEditingAct).not.toHaveBeenCalled();
  expect(refreshData).not.toHaveBeenCalled();
});

test('технадзор может открыть шестое уведомление и вернуться без подписи акта', () => {
  const user = {id:21, name:'Инспектор', role:'технадзор', companyId:3, projectId:41};
  const hiddenActs = Array.from({length:6}, (_, i) => ({
    id:i+1, companyId:3, projectId:41, actNumber:'А'+(i+1), workName:'Опора '+(i+1),
  }));
  const setEditingAct = jest.fn();
  const {computeNotifications} = createProjectDashboardRuntime({user});
  const {refreshData} = renderCabinet({user, hiddenActs, computeNotifications, setEditingAct, prescriptionsList:[]});
  const notes = within(screen.getByRole('region',{name:'Уведомления по объекту'}));
  const previous = () => notes.getByRole('button',{name:'Предыдущие уведомления'});
  expect(previous()).toBeDisabled();
  fireEvent.click(notes.getByRole('button',{name:'Следующие уведомления'}));
  const last = notes.getByRole('button',{name:/Опора 6/});
  fireEvent.click(last);
  expect(last).toHaveAttribute('aria-controls','supervisor-acts');
  fireEvent.click(screen.getByRole('button',{name:'К уведомлению'}));
  expect(last).toHaveFocus();
  fireEvent.click(previous());
  expect(notes.getByRole('button',{name:/Опора 1/})).toHaveFocus();
  expect(notes.queryByText(/Опора 6/)).toBeNull();
  expect(setEditingAct).not.toHaveBeenCalled();
  expect(refreshData).not.toHaveBeenCalled();
});

test.each([
  ['2026-12-27', '27.12.2026'],
  ['2026-12-27T22:10:00Z', '28.12.2026, 01:10 МСК'],
  ['27.12.2026', '27.12.2026'],
])('технадзор — дата %s в осмотре, входном контроле и журнале работ', (date, expected) => {
  const user = { id: 21, role: 'технадзор', companyId: 3, projectId: 41 };
  const companyContext = { mode: 'company', selectedCompanyId: 3, companies: [{ companyId: 3, role: user.role }] };
  const scopeKey = qualityJournalScopeKey(companyContext, user);
  const row = { id: 1, projectId: 41, companyId: 3 };
  renderCabinet({
    user, companyContext,
    qualityJournalLoadState: { inspections: { scopeKey, revision: getQualityJournalRevision(), complete: true, status: 'ready' } },
    supervisorActs: [{ ...row, actNumber: 'А-7', actType: 'Осмотр', date }],
    workJournal: [{ ...row, description: 'Монтаж', masterName: 'Мастер', date, status: 'В работе' }],
    materialInspections: [
      { ...row, materialName: 'Кабель', supplier: 'Завод', quantity: 2, unit: 'м', receivedAt: date },
      { ...row, id: 2, projectId: 55, materialName: 'Другой участок', receivedAt: '2027-01-01' },
    ],
    prescriptionsList: [{ ...row, violation: 'Стык', status: 'Закрыто', deadline: '2026-12-31' }],
  });
  expect(screen.getByText(expected)).toBeInTheDocument();
  expect(screen.getByText('2 м · Завод · ' + expected)).toBeInTheDocument();
  expect(screen.getByText('Мастер · ' + expected + ' · В работе')).toBeInTheDocument();
  expect(screen.getByText('Закрыто · до 31.12.2026')).toBeInTheDocument();
  expect(screen.queryByText('Другой участок')).not.toBeInTheDocument();
});

test('пустая дата в журнале не оставляет лишний разделитель', () => {
  renderCabinet({ workJournal: [{ id: 7, companyId: 3, projectId: 41, description: 'Монтаж',
    masterName: 'Мастер', status: 'В работе' }] });
  expect(screen.getByText('Мастер · В работе')).toBeInTheDocument();
});
