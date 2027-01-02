import { createProjectDashboardRuntime } from '../dashboard/projectDashboardRuntime';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CustomerCabinetPage from '../../components/CustomerCabinetPage';
import useProgressData from './useProgressData';

jest.mock('./useProgressData');
const nativeFetch = global.fetch;
beforeEach(() => {
  // The unrelated settlement panel may mount in every cabinet test.
  // Keep its request pending unless the scenario explicitly supplies a response.
  global.fetch = jest.fn(() => new Promise(() => {}));
});
afterEach(() => { jest.useRealTimers(); global.fetch = nativeFetch; });
const props = {
  user: { id: 1, projectId: 3, companyId: 2, name: 'Customer' },
  projects: [{ id: 3, companyId: 2, name: 'Site', progress: 40 }],
  C: {}, card: {}, workJournal: [], projectStages: [], hiddenActs: [], unexpectedWorksList: [],
  prescriptionsList: [], contracts: [], computeNotifications: () => [],
};
test.each([{ loading: true }, { loading: false, error: 'Load failed' }])('unavailable data is never rendered as an empty project: %j', state => {
  useProgressData.mockReturnValue({ ...state, estimates: [], journal: [] });
  render(<CustomerCabinetPage {...props} />);
  expect(screen.queryByText('Смета подрядчиком ещё не загружена.')).toBeNull();
  expect(screen.queryByText('Подрядчик пока не загружал фото работ.')).toBeNull();
  expect(screen.queryByText('Записей нет')).toBeNull();
  expect(screen.queryByText('40%')).toBeNull();
});

test('budget card keeps kopecks in both the project and contract totals', () => {
  useProgressData.mockReturnValue({
    loading: false,
    estimates: [{
      id: 7, name: 'Договор', version: '1', sectionsLoaded: true,
      sections: [{ name: 'Работы', items: [
        { name: 'Штукатурка', type: 'work', quantity: 1, priceWork: 10.6 },
        { name: 'Окраска', type: 'work', quantity: 1, priceWork: 10.6 },
      ] }],
    }],
    journal: [],
  });
  render(<CustomerCabinetPage {...props} projects={[{ id: 3, companyId: 2, name: 'Site', budget: 21.2 }]}
    estimatePackage={() => 'Основная'} sectionsOfEstimate={estimate => estimate.sections || []}
    estimateItemMaterialSum={() => 0} estimateItemTotal={item => Number(item.quantity) * Number(item.priceWork)} />);
  expect(screen.getAllByText('21,20 ₽').length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByText('22,00 ₽')).not.toBeInTheDocument();
});

test('customer decision sends only the displayed revision, not editable prices or an invented author', async () => {
  useProgressData.mockReturnValue({ loading: true, estimates: [], journal: [] });
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  const refreshData = jest.fn();
  render(<CustomerCabinetPage {...props} refreshData={refreshData} isApprovedEstimateChangeStatus={() => false}
    customerRecordsLoadState={{ extraWorks: { scope: '1:2:3:', status: 'ready' } }}
    unexpectedWorksList={[
      {id:4,companyId:2,projectId:3,projectName:'Site',status:'Ожидает согласования',description:'Без цены',price:0,total:0},
      { id: 5, companyId: 2, projectId: 3, projectName: 'Site',
      status: 'Ожидает согласования', description: 'Extra', price: 150, total: 300, revision: 'revision-1' }]} />);
  expect(screen.queryByText(/Без цены/)).toBeNull();
  expect(screen.getByRole('button',{name:'Не согласен'})).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Согласен' }));
  await waitFor(() => expect(refreshData).toHaveBeenCalledTimes(1));
  const decision = fetch.mock.calls.find(([url]) => String(url).includes('/unexpected-works/5/customer-decision'));
  expect(decision[0]).toContain('/unexpected-works/5/customer-decision');
  expect(JSON.parse(decision[1].body)).toEqual({ decision: 'approve', revision: 'revision-1' });
  window.confirm.mockRestore();
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));

const paymentProps = {
  ...props,
  customerRecordsLoadState: { payments: { scope: '1:2:3:', status: 'ready' }, stages: { scope: '1:2:3:', status: 'ready' } },
  projectPayments: [{ id: 1, projectId: 3, companyId: 2, amount: 120.75, date: '2026-12-01' }],
};
test('payments remain visible without inventing a negative difference when the budget is unknown', () => {
  useProgressData.mockReturnValue({ loading: false, error: 'failed', estimates: [], journal: [] });
  const view = render(<CustomerCabinetPage {...paymentProps} />);
  expect(screen.getAllByText('120,75 ₽').length).toBeGreaterThan(0);
  expect(screen.queryByText('-120,75 ₽')).toBeNull();
  view.rerender(<CustomerCabinetPage {...paymentProps} projects={[{ ...props.projects[0], budget: 191 }]} />);
  expect(screen.getByText('70,25 ₽')).toBeTruthy();
});
test('all equal instalments can be reconciled with the total beyond the eighth payment', () => {
  useProgressData.mockReturnValue({ loading: false, estimates: [], journal: [] });
  const payments = Array.from({ length: 9 }, (_, i) => ({
    ...paymentProps.projectPayments[0], id: i+1, date: '2026-12-0' + (i+1), amount: 20.11,
  }));
  render(<CustomerCabinetPage {...paymentProps} projectPayments={[...payments, { ...payments[0], companyId: 4 }]} />);
  expect(screen.queryByText('-180,99 ₽')).toBeNull();
  expect(screen.getByText('180,99 ₽')).toBeTruthy();
  expect(screen.getAllByText('20,11 ₽')).toHaveLength(8);
  fireEvent.click(screen.getByRole('button', { name: /Показать все платежи/ }));
  expect(screen.getByText('09.12.2026')).toBeTruthy();
  expect(screen.getAllByText('20,11 ₽')).toHaveLength(9);
  fireEvent.click(screen.getByRole('button', { name: /Свернуть платежи/ }));
  expect(screen.queryByText('09.12.2026')).toBeNull();
});

test('a warranty draft resets when the active company changes with snake-case project fields', () => {
  useProgressData.mockReturnValue({ loading: false, estimates: [], journal: [] });
  const cabin = companyId => <CustomerCabinetPage {...props}
    user={{ ...props.user, companyId }} projects={[{ id: 3, name: 'Лицей', company_id: companyId }]} />;
  const view = render(cabin(2));
  fireEvent.change(screen.getByLabelText('Что нужно исправить'), { target: { value: 'Первый объект' } });
  view.rerender(cabin(4));
  expect(screen.getByLabelText('Что нужно исправить')).toHaveValue('');
});


test('customer work menu reaches the existing sections without new requests or losing a draft', async () => {
  useProgressData.mockReturnValue({ loading: false, estimates: [], journal: [] });
  const originalFetch = global.fetch;
  const fetchMock = jest.fn(async () => ({
    ok: true, json: async () => ({
      companyId: 2, projectId: 3, contractAmount: '500.00', acceptedAmount: '300.00',
      paidAmount: '200.00', advanceCredited: '0.00', retentionAmount: '0.00',
      cashReceived: '200.00', unlinkedAmount: '0.00', remainingDebt: '100.00',
      reconciled: true, issues: [], contracts: [],
    }),
  }));
  global.fetch = fetchMock;
  try {
    render(<CustomerCabinetPage {...paymentProps} />);
    await screen.findByText('Остаток долга заказчика');
    const menu = screen.getByRole('navigation', { name: 'Меню' });
    const expected = [
      ['Объект', 'customer-object', 'Site'],
      ['Ход работ', 'customer-progress', 'Этапы не добавлены'],
      ['Фото и журнал', 'customer-journal', 'Журнал производства работ'],
      ['АОСР', 'customer-acts', 'Акты освидетельствования скрытых работ'],
      ['Согласования', 'customer-approvals', 'Изменения к смете'],
      ['Смета', 'customer-estimate', 'Согласованная смета договора'],
      ['КС-2 и КС-3', 'customer-statements', 'Расчёты КС-2 и КС-3'],
      ['Документы', 'customer-documents', 'Документы и письма'],
      ['Расчёты', 'customer-settlement', 'Платежи по объекту'],
      ['Замечания', 'customer-remarks', 'Мои замечания подрядчику'],
      ['Гарантия', 'customer-warranty', 'Гарантийные обращения'],
    ];
    expect(within(menu).getAllByRole('button')).toHaveLength(expected.length);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/customer-settlement');
    const foundAt = screen.getByLabelText('Когда обнаружено');
    expect(foundAt.closest('.cabinet-field-focus')).toContainElement(screen.getByLabelText(/Фотография \(до 10 МБ\)/));
    foundAt.focus();
    expect(foundAt).toHaveFocus();
    fireEvent.change(foundAt, {target: {value: '2026-01-15'}});
    fireEvent.change(screen.getByLabelText('Что нужно исправить'), { target: { value: 'Черновик обращения' } });
    for (const [label, id, content] of expected) {
      const button = within(menu).getByRole('button', { name: label });
      expect(button).toBeEnabled();
      expect(button).toHaveAttribute('aria-controls', id);
      expect(button.style.minHeight).toBe('44px');
      const targets = document.querySelectorAll('#' + id);
      expect(targets).toHaveLength(1);
      const target = targets[0];
      expect(target).toHaveTextContent(content);
      target.scrollIntoView = jest.fn();
      fireEvent.click(button);
      expect(target.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
      expect(target).toHaveFocus();
    }
    expect(document.getElementById('customer-progress')).toHaveTextContent('Прогресс');
    expect(document.getElementById('customer-journal')).toHaveTextContent('Фото-отчёт');
    expect(document.getElementById('customer-settlement')).toHaveTextContent('Окончательный расчёт по договору');
    expect(document.getElementById('customer-settlement')).toHaveTextContent('120,75 ₽');
    expect(screen.getByLabelText('Когда обнаружено')).toHaveValue('2026-01-15');
    expect(screen.getByLabelText('Что нужно исправить')).toHaveValue('Черновик обращения');
    menu.scrollIntoView = jest.fn();
    fireEvent.click(screen.getByRole('button', { name: 'К меню' }));
    expect(menu.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    expect(menu).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    global.fetch = originalFetch;
  }
});

test('without an assigned object the customer menu contains no active section links', () => {
  useProgressData.mockReturnValue({ loading: false, estimates: [], journal: [] });
  const originalFetch = global.fetch;
  const fetchMock = jest.fn();
  global.fetch = fetchMock;
  try {
    render(<CustomerCabinetPage {...props} projects={[]} />);
    const menu = screen.getByRole('navigation', { name: 'Меню' });
    const buttons = within(menu).getAllByRole('button');
    expect(buttons).toHaveLength(11);
    buttons.forEach(button => {
      expect(button).toBeDisabled();
      expect(button).not.toHaveAttribute('aria-controls');
    });
    expect(screen.getByText('Объект не найден. Обратитесь к подрядчику.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'К меню' })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  } finally {
    global.fetch = originalFetch;
  }
});

test('сводка показывает назначенный объект и отличает оценку подрядчика от подтверждённых объёмов', () => {
  useProgressData.mockReturnValue({loading:false,estimates:[],journal:[]});
  const {rerender} = render(<CustomerCabinetPage {...props}/>);
  const day = within(screen.getByRole('region',{name:'Ход строительства'}));
  expect(day.getByRole('progressbar')).toHaveAttribute('aria-valuenow','40');
  expect(day.getByText('Оценка подрядчика')).toBeVisible();
  const projects = [{...props.projects[0],estimateSummary:{source:'confirmed', percent:0, plan:0, done:0}},
    {id:3,companyId:4,name:'Другой объект',progress:80}];
  rerender(<CustomerCabinetPage {...props} projects={projects}/>);
  expect(day.getByRole('progressbar')).toHaveAttribute('aria-valuenow','0');
  expect(day.getByText('По подтверждённым объёмам работ сметы')).toBeVisible();
  expect(day.queryByText('Другой объект')).toBeNull();
  useProgressData.mockReturnValue({loading:true,estimates:[],journal:[]});
  rerender(<CustomerCabinetPage {...props} projects={projects}/>);
  expect(day.queryByRole('progressbar')).toBeNull();
});

test('считает только доступные согласования с ценой после загрузки нужной компании', () => {
  useProgressData.mockReturnValue({loading:false,estimates:[],journal:[]});
  const row = {companyId:2,projectId:3,status:'Ожидает согласования',price:100,total:200};
  const data = {...props,isApprovedEstimateChangeStatus:()=>false,unexpectedWorksList:[
    {...row,id:1},{...row,id:2,companyId:5},{...row,id:3,projectId:5},{...row,id:4,total:0,price:0},
  ]};
  const {rerender} = render(<CustomerCabinetPage {...data} customerRecordsLoadState={{extraWorks:{scope:'1:2:3:',status:'ready'}}}/>);
  const day = within(screen.getByRole('region',{name:'Ход строительства'}));
  expect(day.getByText('Изменения к смете на согласовании — 1')).toBeVisible();
  expect(day.queryByText(/₽/)).toBeNull();
  expect(document.getElementById('customer-approvals')).not.toHaveTextContent('undefined');
  rerender(<CustomerCabinetPage {...data} customerRecordsLoadState={{extraWorks:{scope:'1:5:3:',status:'ready'}}}/>);
  expect(day.queryByText(/на согласовании/)).toBeNull();
});

test('завершение этапов отделено от общего процента готовности', () => {
  useProgressData.mockReturnValue({loading:false,estimates:[],journal:[]});
  const stage = {companyId:2,projectId:3,status:'Завершён'};
  render(<CustomerCabinetPage {...props} customerRecordsLoadState={{stages:{scope:'1:2:3:',status:'ready'}}} projectStages={[
    {...stage,id:1,name:'Подготовка'}, {...stage,id:2,name:'Фасад',status:'В работе'},
    {...stage,id:3,name:'Другое здание',companyId:7},
  ]}/>);
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow','40');
  expect(screen.getByText('Завершено 1 из 2')).toBeVisible();
  expect(screen.queryByText('Другое здание')).toBeNull();
  expect(document.getElementById('customer-progress')).not.toHaveTextContent('undefined');
});

test('из уведомления заказчика можно открыть свой раздел и вернуться без подтверждения', () => {
  useProgressData.mockReturnValue({loading:false,estimates:[],journal:[]});
  const user = {...props.user, role:'заказчик'};
  const ready = {scope:'1:2:3:',status:'ready'};
  const change = {id:5,companyId:2,projectId:3,status:'Ожидает согласования',price:20,total:100,description:'Отделка'};
  const act = {id:7,companyId:2,projectId:3,workName:'Проводка',actNumber:'А7',revision:1};
  const data = {
    ...props, user, isApprovedEstimateChangeStatus:()=>false,
    hiddenActs:[act,{...act,id:8,companyId:4,projectName:'Site',workName:'Чужой акт'}],
    unexpectedWorksList:[change,{...change,id:6,projectId:9,projectName:'Site',description:'Другая смета'}],
  };
  const {computeNotifications} = createProjectDashboardRuntime(data);
  const page = state => <CustomerCabinetPage {...data} computeNotifications={computeNotifications} customerRecordsLoadState={state}/>;
  const {rerender} = render(page({extraWorks:ready,hiddenActs:ready}));
  const notices = within(screen.getByRole('region',{name:'Уведомления по объекту'}));
  expect(notices.getAllByRole('button')).toHaveLength(2);
  expect(notices.queryByText(/Чужой акт|Другая смета/)).toBeNull();
  const calls = global.fetch.mock.calls.length;
  for (const [label, id] of [[/Отделка/,'customer-approvals'],[/Проводка/,'customer-acts']]) {
    const trigger = notices.getByRole('button',{name:label});
    expect(trigger).toHaveAttribute('aria-controls',id);
    fireEvent.click(trigger);
    expect(document.getElementById(id)).toHaveFocus();
    fireEvent.click(screen.getByRole('button',{name:'К уведомлению'}));
    expect(trigger).toHaveFocus();
  }
  expect(global.fetch).toHaveBeenCalledTimes(calls);
  rerender(page({extraWorks:{...ready,status:'error'},hiddenActs:{...ready,scope:'1:4:3:'}}));
  expect(screen.queryByRole('region',{name:'Уведомления по объекту'})).toBeNull();
});

test('переход по уведомлению показывает замечание за пределами первых десяти строк', () => {
  useProgressData.mockReturnValue({loading:false,estimates:[],journal:[]});
  const user = {...props.user,role:'заказчик'};
  // GET /prescriptions returns newest IDs first, without an assignee for customer remarks.
  const row = {companyId:2,projectId:3,createdByUserId:user.id,issuedByRole:'Заказчик',responsible:''};
  const prescriptionsList = [
    {...row,id:12,createdByUserId:8,status:'На проверке',violation:'Замечание другого автора'},
    ...Array.from({length:10}, (_,i) => ({...row,id:11-i,status:'Закрыто',violation:'Архив ' + i})),
    {...row,id:1,status:'На проверке',violation:'Проверить откос'},
  ];
  const {computeNotifications} = createProjectDashboardRuntime({user,prescriptionsList});
  render(<CustomerCabinetPage {...props} user={user} prescriptionsList={prescriptionsList}
    computeNotifications={computeNotifications}/>);
  const target = document.getElementById('customer-remarks');
  const section = within(target);
  const calls = global.fetch.mock.calls.length;
  const notice = screen.getByRole('button',{name:/Проверить откос/});
  expect(section.queryByText('Проверить откос')).toBeNull();
  // Capture the layout at scroll time, not just the final focus.
  const scrolls = [];
  const capture = element => scrolls.push([
    element.id,
    Boolean(section.queryByRole('button',{name:'К уведомлению'})),
    Boolean(section.queryByRole('group',{name:'Замечание из уведомления'})),
  ]);
  target.scrollIntoView = () => capture(target);
  notice.scrollIntoView = () => capture(notice);
  fireEvent.click(notice);
  expect(target).toHaveFocus();
  const selected = section.getByRole('group',{name:'Замечание из уведомления'});
  expect(selected).toHaveTextContent('Проверить откос');
  expect(section.getByText('Проверить откос')).toBeVisible();
  expect(selected.nextElementSibling).toBe(section.getByPlaceholderText('Опишите замечание...'));
  expect(section.getAllByText(/^Архив /)).toHaveLength(10);
  expect(screen.queryByText(/Замечание другого автора/)).toBeNull();
  fireEvent.click(section.getByRole('button',{name:'К уведомлению'}));
  expect(notice).toHaveFocus();
  expect(scrolls).toEqual([[target.id, true, true], [notice.id, false, false]]);
  expect(section.queryByText('Проверить откос')).toBeNull();
  expect(global.fetch).toHaveBeenCalledTimes(calls);
});

test('выбор замечания с одинаковым текстом следует за ID и сбрасывается при смене списка', () => {
  useProgressData.mockReturnValue({loading:false,estimates:[],journal:[]});
  const user = {...props.user,role:'заказчик'};
  const row = {companyId:2,projectId:3,createdByUserId:user.id,responsible:'',status:'На проверке',violation:'Проверить шов'};
  const first = {...row,id:21,deadline:'2027-01-02'};
  const second = {...row,id:20,deadline:'2027-01-03'};
  const {computeNotifications} = createProjectDashboardRuntime({user});
  const page = rows => <CustomerCabinetPage {...props} user={user} prescriptionsList={rows}
    computeNotifications={computeNotifications}/>;
  const {rerender} = render(page([first,second]));
  const section = within(document.getElementById('customer-remarks'));
  const buttons = screen.getAllByRole('button',{name:/Проверить шов/});
  fireEvent.click(buttons[1]);
  expect(section.getByRole('group',{name:'Замечание из уведомления'})).toHaveTextContent('03.01.2027');
  expect(section.getAllByText('Проверить шов')).toHaveLength(2);
  fireEvent.click(section.getByRole('button',{name:'К уведомлению'}));
  expect(buttons[1]).toHaveFocus();
  expect(section.queryByRole('group',{name:'Замечание из уведомления'})).toBeNull();
  expect(section.getAllByText(/На проверке · до/)[0]).toHaveTextContent('02.01.2027');
  fireEvent.click(buttons[0]);
  rerender(page([second]));
  expect(section.queryByRole('group',{name:'Замечание из уведомления'})).toBeNull();
  expect(section.queryByRole('button',{name:'К уведомлению'})).toBeNull();
  expect(section.getByText(/На проверке · до/)).toHaveTextContent('03.01.2027');
});

test('заказчик листает уведомления, возвращается к одиннадцатому и не переносит выбор на другой объект', () => {
  useProgressData.mockReturnValue({loading:false, estimates:[], journal:[]});
  const page = (count, projectId = 3) => {
    const user = {...props.user, role:'заказчик', projectId};
    const projects = [{...props.projects[0], id:projectId}];
    const prescriptionsList = Array.from({length:count}, (_, index) => ({
      id:20-index, projectId, companyId:2, createdByUserId:user.id,
      status:'На проверке', violation:'Осмотр ' + (index+1),
    }));
    const {computeNotifications} = createProjectDashboardRuntime({user});
    return <CustomerCabinetPage {...props} {...{user, projects, prescriptionsList, computeNotifications}} />;
  };
  const {rerender} = render(page(11));
  const notes = within(screen.getByRole('region',{name:'Уведомления по объекту'}));
  const next = () => notes.getByRole('button',{name:'Следующие уведомления'});
  const calls = global.fetch.mock.calls.length;
  expect(notes.getByText('1–5 из 11')).toBeVisible();
  expect(notes.queryByText(/Осмотр 6$/)).toBeNull();
  fireEvent.click(next());
  expect(notes.getByRole('button',{name:/Осмотр 6$/})).toHaveFocus();
  fireEvent.click(next());
  expect(next()).toBeDisabled();
  expect(notes.getByText('11 из 11')).toBeVisible();
  const last = notes.getByRole('button',{name:/Осмотр 11$/});
  expect(last).toHaveFocus();
  fireEvent.click(last);
  expect(screen.getByRole('group',{name:'Замечание из уведомления'})).toHaveTextContent('Осмотр 11');
  fireEvent.click(screen.getByRole('button',{name:'К уведомлению'}));
  expect(last).toHaveFocus();
  expect(screen.queryByText('Осмотр 11')).toBeNull();
  expect(global.fetch).toHaveBeenCalledTimes(calls);
  fireEvent.click(last);
  rerender(page(11, 4));
  expect(notes.getByText('1–5 из 11')).toBeVisible();
  expect(screen.queryByRole('group',{name:'Замечание из уведомления'})).toBeNull();
  fireEvent.click(next());
  rerender(page(5, 4));
  expect(notes.getAllByRole('button')).toHaveLength(5);
  rerender(page(11, 4));
  expect(notes.getByText('1–5 из 11')).toBeVisible();
});

test.each([
  [1, '1 работа'], [2, '2 работы'], [5, '5 работ'], [11, '11 работ'],
  [14, '14 работ'], [21, '21 работа'], [22, '22 работы'],
])('заказчик видит корректное число подтверждённых работ за сегодня и за месяц (%i)', (count, label) => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-30T10:00:00Z'));
  const confirmedAt = new Date().toISOString();
  const journal = Array.from({ length: count }, (_, i) => ({
    id: i + 1, projectId: 3, companyId: 2, status: 'Подтверждено', confirmedAt, description: 'Этаж ' + (i + 1),
  }));
  useProgressData.mockReturnValue({ loading: false, estimates: [], journal });
  render(<CustomerCabinetPage {...props} matchSearch={() => true} fmtMeasure={() => '1 м'} />);
  const progress = within(screen.getByRole('region', { name: 'Ход работ' }));
  expect(progress.getByText(label)).toBeVisible();
  expect(progress.getByText('📅 Сегодня сделано: ' + label)).toBeVisible();
});

test.each([
  ['Открыт', 'Открыто'], ['Закрыт', 'Закрыто'], ['Устранён', 'Дефект устранён'], ['В работе', 'В работе'],
])('статус гарантийного обращения отображается без изменения записи (%s)', (status, label) => {
  const row = Object.freeze({ id: 11, companyId: 2, projectId: 3, createdByUserId: 1, status, description: 'Окно' });
  useProgressData.mockReturnValue({ loading: false, estimates: [], journal: [] });
  render(<CustomerCabinetPage {...props} user={{ ...props.user, role: 'заказчик' }} warrantyDefects={[row]}
    customerRecordsLoadState={{ warranty: { scope: '1:2:3:', status: 'ready' } }} />);
  expect(screen.getByText('Обращение № 11 · ' + label)).toBeVisible();
  expect(row.status).toBe(status);
});

test('журнал, фото и гарантия показывают календарную дату, а время устранения учитывает полночь в Москве', () => {
  const row = {companyId:2, projectId:3, createdByUserId:1, id:11};
  const ready = {scope:'1:2:3:',status:'ready'};
  useProgressData.mockReturnValue({loading:false,estimates:[],journal:[
    {...row,description:'Фасад',status:'Подтверждено',date:'2028-02-29',photoUrl:'/photo.test'},
    {...row,id:12,description:'Двери',status:'Подтверждено',photoUrl:'/door.test'},
  ]});
  render(<CustomerCabinetPage {...props} user={{...props.user,role:'заказчик'}}
    projects={[{...props.projects[0],warrantyEndDate:'2029-01-31'}]}
    warrantyDefects={[{...row,description:'Ремонт',fixedAt:'2026-12-31T21:05:00Z'},
      {...row,id:12,createdByUserId:5,description:'Другой автор',fixedAt:'2029-01-20'}]}
    customerRecordsLoadState={{warranty:ready,extraWorks:ready}}
    unexpectedWorksList={[{...row,status:'Отклонено',description:'Дополнение',approvedAt:'2026-12-31T21:10:00Z'}]}
    isApprovedEstimateChangeStatus={()=>false} matchSearch={()=>true} fmtMeasure={()=>'1 м'} />);
  expect(screen.getByText('29.02.2028 · Подтверждено')).toBeVisible();
  expect(screen.getByTitle('Фасад · 29.02.2028')).toBeVisible();
  expect(screen.getByTitle('Двери')).toBeVisible();
  expect(screen.getByText('Гарантия до 31.01.2029')).toBeVisible();
  expect(screen.getByText('Устранено: 01.01.2027, 00:05 МСК')).toBeVisible();
  expect(screen.getByText(/Дополнение.*01\.01\.2027, 00:10 МСК/)).toBeVisible();
  expect(screen.queryByText('Другой автор')).toBeNull();
});

test('stages distinguish pending, error and confirmed empty and never reuse stale rows', () => {
  useProgressData.mockReturnValue({loading:false,estimates:[],journal:[]});
  const stage = {companyId:2,projectId:3,id:1,name:'Монтаж'};
  const page = (status, scope='1:2:3:', rows=[stage]) => <CustomerCabinetPage {...props}
    projectStages={rows} customerRecordsLoadState={{stages:{scope,status,error:'Этапы не удалось загрузить'}}}/>;
  const {rerender} = render(page('loading'));
  expect(screen.queryByText('Монтаж')).toBeNull();
  expect(screen.queryByText('Этапы не добавлены')).toBeNull();
  rerender(page('error'));
  expect(screen.getByText('Этапы не удалось загрузить')).toBeVisible();
  expect(screen.getByRole('button',{name:'Повторить загрузку этапов'})).toBeVisible();
  expect(screen.queryByText('Этапы не добавлены')).toBeNull();
  rerender(page('ready','1:7:3:'));
  expect(screen.queryByText('Монтаж')).toBeNull();
  rerender(page('ready','1:2:3:',[]));
  expect(screen.getByText('Этапы не добавлены')).toBeVisible();
  rerender(page('ready'));
  expect(screen.getByText('Монтаж')).toBeVisible();
});

test('customer sees only KS publication guidance when journal rows are not signed', () => {
  useProgressData.mockReturnValue({ loading: false, estimates: [], journal: [] });
  render(<CustomerCabinetPage
    {...props}
    customerRecordsLoadState={{ extraWorks: { scope: '1:2:3:', status: 'ready' } }}
    workJournal={[{ id: 32, companyId: 2, projectId: 3, status: 'Новый', description: 'Дневной акт' }]}
  />);
  const statements = document.getElementById('customer-statements');
  expect(statements).toHaveTextContent(
    'Работы в журнале уже есть, но подписанные КС-2 и КС-3 ещё не опубликованы подрядчиком.'
  );
  expect(statements).not.toHaveTextContent('Документы → Акты');
  expect(statements).toHaveTextContent('После оформления и публикации КС-2/КС-3 они появятся здесь.');
});

test('customer sees the same KS publication guidance for confirmed work without a signed settlement act', () => {
  useProgressData.mockReturnValue({ loading: false, estimates: [], journal: [] });
  render(<CustomerCabinetPage
    {...props}
    customerRecordsLoadState={{ extraWorks: { scope: '1:2:3:', status: 'ready' } }}
    workJournal={[{
      id: 37, companyId: 2, projectId: 3, status: 'Подтверждено',
      settlementActStatus: 'Не подписан', description: 'Подтверждённая работа',
    }]}
  />);
  expect(document.getElementById('customer-statements')).toHaveTextContent(
    'Работы в журнале уже есть, но подписанные КС-2 и КС-3 ещё не опубликованы подрядчиком.'
  );
});
