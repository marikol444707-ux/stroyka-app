import { fireEvent, render, screen, within } from '@testing-library/react';
import SystemOwnerCabinet from './SystemOwnerCabinet';

const orig = global.fetch;
afterEach(() => {
  global.fetch = orig;
  window.localStorage.clear();
});
const companies = [21,22].map(id => ({
  id, name:'Юг', inn:'1000'+id, platform_account_id:2, platform_account_name:'Строитель',
  plan:'starter', monthly_fee:19900, users_active_count:2, active:true,
}));
async function start(role='system_owner', feature={}) {
  global.fetch = jest.fn(async url => ({
    ok:true, json:async () => ({
      '/system/dashboard':{},
      '/system/companies':companies,
      '/system/referral-partners?after=0':{partners:[{id:7,name:'Тестовый партнёр',code:'TESTPART01'}],next:null},
      '/system/company-features/jev':{companies:companies.map(c => ({
        companyId:c.id, companyName:c.name, enabled:c.id===21, monthlyFee:'1300', companyActive:true, inn:c.inn, ...feature,
      }))},
      '/health':{service:'stroyka-backend',ok:true,version:'test123',db:{ok:true,latencyMs:7}},
      '/system/service':{ok:true,jobs:{available:true,queued:1,running:0,failed:0,succeeded:4},
        restore:{checked:true,ok:true,checkedAt:'2026-12-26T10:00:00Z',dumpName:'copy.dump',result:'Проверка копии пройдена'}},
    }[url] || []),
  }));
  const view = render(workspace(role));
  await screen.findByText('🏢 Активные компании');
  return view;
}
const workspace = role => <SystemOwnerCabinet API="" user={{role, id:9, name:'Проверка'}}
  C={{}} badge={()=>({})} card={{}} btnG={{}} />;
function findCompany() {
  fireEvent.change(screen.getByRole('searchbox'), {target:{value:'100021'}});
  fireEvent.click(screen.getByRole('button', {name:/ИНН 100021/}));
}
test('owner groups all tools and drills into one exact company including JEV', async () => {
  await start();
  const menu = screen.getByRole('navigation');
  expect(within(menu).getAllByRole('group')).toHaveLength(6);
  expect(within(menu).getByRole('group', {name:'Клиенты'})).toBeInTheDocument();
  expect(within(menu).getByRole('group', {name:'Сервис'})).toBeInTheDocument();
  expect(within(menu).getAllByRole('button', {pressed:false})).toHaveLength(16);
  findCompany();
  expect(screen.getByText('Включён')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Управлять подключениями'));
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(screen.queryByText(/100022/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Показать все компании'));
  expect(screen.getAllByRole('article')).toHaveLength(2);
});
test.each(['system_owner', 'platform_admin'])('opens referrals from the tariffs menu for %s', async role => {
  await start(role);
  const menu = screen.getByRole('navigation');
  fireEvent.click(within(menu).getByRole('button', {name:/Все разделы/}));
  const tariffs = within(menu).getByRole('group', {name:'Тарифы'});
  fireEvent.click(within(tariffs).getByRole('button', {name:'Партнёрская программа'}));
  expect(await screen.findByRole('heading', {name:'Партнёрская программа'})).toBeInTheDocument();
  expect(await screen.findByRole('option', {name:/Тестовый партнёр/})).toBeInTheDocument();
  expect(within(tariffs).getByRole('button', {name:'Партнёрская программа', pressed:true})).toBeInTheDocument();
});

test('restores referrals for the platform administrator after remount', async () => {
  const view = await start('platform_admin');
  const menu = screen.getByRole('navigation');
  fireEvent.click(within(menu).getByRole('button', {name:/Все разделы/}));
  fireEvent.click(within(menu).getByRole('button', {name:'Партнёрская программа'}));
  await screen.findByRole('option', {name:/Тестовый партнёр/});
  view.unmount();
  render(workspace('platform_admin'));
  expect(await screen.findByRole('heading', {name:'Партнёрская программа'})).toBeInTheDocument();
  expect(await screen.findByRole('option', {name:/Тестовый партнёр/})).toBeInTheDocument();
});

test('falls back to the dashboard if the remembered tab is unavailable to the role', async () => {
  window.localStorage.setItem('stroyka.platformTab:9::platform_support', 'payments');
  await start('platform_support');
  expect(screen.queryByRole('button', {name:/Платежи/})).not.toBeInTheDocument();
  expect(global.fetch.mock.calls.some(([url]) => url.includes('/system/payments'))).toBe(false);
});

test('support cannot issue invoices or change products from shortcuts', async () => {
  await start('platform_support');
  expect(screen.queryByRole('button', {name:'Партнёрская программа'})).not.toBeInTheDocument();
  findCompany();
  expect(screen.queryByText('Счёт за тариф')).not.toBeInTheDocument();
  expect(screen.queryByText('Пригласить директора')).toBeNull();
  expect(screen.queryByText('Добавить компанию в этот аккаунт')).toBeNull();
  expect(screen.queryByLabelText('Карточка клиентского аккаунта')).toBeNull();
  expect(screen.queryByText('Управлять подключениями')).not.toBeInTheDocument();
  expect(global.fetch.mock.calls.some(([url])=>url.includes('/company-features/'))).toBe(false);
});
test('reports live health and a failed retry clears the previous result', async () => {
  await start();
  fireEvent.click(screen.getByRole('button',{name:/Система/}));
  expect(await screen.findByText('test123')).toBeInTheDocument();
  expect(screen.getByText('Проверка копии пройдена')).toBeInTheDocument();
  expect(screen.getByText('В очереди')).toBeInTheDocument();
  global.fetch.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByText('Проверить ещё раз'));
  expect(await screen.findByText('Не удалось проверить сервис')).toBeInTheDocument();
  expect(screen.queryByText('test123')).toBeNull();
});

test('unavailable service status is not reported as a missing restore check', async () => {
  global.fetch = jest.fn(async url => ({
    ok: url !== '/system/service',
    json: async () => ({
      '/system/dashboard':{},
      '/system/companies':companies,
      '/system/company-features/jev':{companies:[]},
      '/health':{service:'stroyka-backend',ok:true,version:'test123',db:{ok:true,latencyMs:7}},
    }[url] || []),
  }));
  render(<SystemOwnerCabinet API="" user={{role:'system_owner', id:9, name:'Проверка'}} C={{}} badge={()=>({})} card={{}} btnG={{}} />);
  await screen.findByText('🏢 Активные компании');
  fireEvent.click(screen.getByRole('button',{name:/Система/}));
  expect(await screen.findByText('Результат восстановления сейчас недоступен')).toBeInTheDocument();
  expect(screen.getByText('Состояние заданий сейчас недоступно')).toBeInTheDocument();
  expect(screen.queryByText('Проверенного восстановления пока нет')).toBeNull();
  expect(screen.queryByText('Проверка копии пройдена')).toBeNull();
});

test('successful service without a restore check stays distinct from a load error', async () => {
  global.fetch = jest.fn(async url => ({
    ok:true, json:async () => ({
      '/system/dashboard':{},
      '/system/companies':companies,
      '/system/company-features/jev':{companies:[]},
      '/health':{service:'stroyka-backend',ok:true,version:'test123',db:{ok:true,latencyMs:7}},
      '/system/service':{ok:true,jobs:{available:true,queued:0,running:0,failed:0,succeeded:1},
        restore:{checked:false,ok:false,checkedAt:'',dumpName:'',result:'Проверенного восстановления пока нет'}},
    }[url] || []),
  }));
  render(<SystemOwnerCabinet API="" user={{role:'system_owner', id:9, name:'Проверка'}} C={{}} badge={()=>({})} card={{}} btnG={{}} />);
  await screen.findByText('🏢 Активные компании');
  fireEvent.click(screen.getByRole('button',{name:/Система/}));
  expect(await screen.findByText('Проверенного восстановления пока нет')).toBeInTheDocument();
  expect(screen.queryByText('Результат восстановления сейчас недоступен')).toBeNull();
  expect(screen.getByText('Завершены')).toBeInTheDocument();
});

test('an expired paid service does not appear enabled or show a second monthly charge', async () => {
  await start('system_owner', {invoiceManaged:true, available:false});
  findCompany();
  expect(screen.getByText('Отключён')).toBeInTheDocument();
  expect(screen.getByText('По сроку оплаты услуги')).toBeInTheDocument();
  expect(screen.getAllByText(/в месяц$/)).toHaveLength(1);
});

describe('client lifecycle uses existing forms', () => {
  const fixtures = [
    {...companies[0],name:'Клиент А — первая',platform_account_name:'Одинаковое название',
      platform_account_plan:'pro',platform_account_status:'active',
      users_by_role:[{role:'account_owner',active:1,total:1},{role:'директор',active:1,total:2}]},
    {...companies[1],name:'Клиент А — вторая',platform_account_name:'Одинаковое название',
      platform_account_plan:'pro',platform_account_status:'active',users_by_role:[]},
    {...companies[0],id:31,inn:'100031',name:'Клиент Б — первая',platform_account_id:3,
      platform_account_name:'Одинаковое название',platform_account_plan:'starter',
      platform_account_status:'active',users_by_role:[]},
    {...companies[1],id:32,inn:'100032',name:'Клиент Б — вторая',platform_account_id:3,
      platform_account_name:'Одинаковое название',platform_account_plan:'starter'},
  ];

  async function open(role='system_owner') {
    global.fetch = jest.fn(async url => ({
      ok:true,json:async () => ({
        '/system/dashboard':{},
        '/system/companies':fixtures,
        '/system/tariffs':[{id:'pro',name:'Компания',monthlyFee:49900,features:['Бухгалтерия']},
          {id:'starter',name:'Старт',monthlyFee:19900,features:['Склад']}],
        '/system/company-features/jev':{companies:[]},
      }[url] || []),
    }));
    render(<SystemOwnerCabinet API="" user={{role,id:9,name:'Проверка'}} C={{}} badge={()=>({})}
      card={{}} btnG={{}} />);
    await screen.findByText('🏢 Активные компании');
    findCompany();
  }

  test('shows the selected account by ID, switches companies, and opens the prefilled existing-company form', async () => {
    await open();
    const lifecycle=screen.getByRole('region',{name:'Карточка клиентского аккаунта'});
    expect(within(lifecycle).getByText('Бухгалтерия')).toBeInTheDocument();
    expect(within(lifecycle).getByText(/Клиент А — вторая/)).toBeInTheDocument();
    expect(within(lifecycle).queryByText(/Клиент Б/)).toBeNull();
    expect(within(lifecycle).getByText(/Директоры: 1 активных \/ 2 всего/)).toBeInTheDocument();
    fireEvent.click(within(lifecycle).getByRole('button',{name:/Клиент А — вторая/}));
    expect(within(lifecycle).getByRole('button',{name:/Клиент А — вторая/,pressed:true})).toBeInTheDocument();
    fireEvent.click(screen.getByText('Добавить компанию в этот аккаунт'));
    expect(screen.getByLabelText('Аккаунт новой компании')).toHaveValue('2');
    expect(screen.getByPlaceholderText(/Компания \/ юрлицо/)).toHaveValue('');
    expect(screen.getByPlaceholderText('₽ в месяц')).toHaveValue(49900);
    expect(screen.queryByPlaceholderText(/Клиентский аккаунт \/ группа/)).toBeNull();
    expect(global.fetch.mock.calls.some(([,o])=>o?.method==='POST')).toBe(false);
  });

  test('opens the director invitation for the exact company, does not submit it, and switches accounts', async () => {
    await open();
    fireEvent.click(screen.getByText('Пригласить директора'));
    expect(screen.getByLabelText('Аккаунт приглашения')).toHaveValue('2');
    expect(screen.getByLabelText('Компания приглашения')).toHaveValue('21');
    expect(screen.getByLabelText('Роль приглашения')).toHaveValue('директор');
    expect(within(screen.getByLabelText('Компания приглашения')).queryByText(/Клиент Б/)).toBeNull();
    fireEvent.click(screen.getByText('К сводке клиента'));
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'100032'}});
    fireEvent.click(screen.getByRole('button',{name:/ИНН 100032/}));
    const lifecycle=screen.getByRole('region',{name:'Карточка клиентского аккаунта'});
    expect(within(lifecycle).getByText('Склад')).toBeInTheDocument();
    expect(within(lifecycle).getByText(/Директоры: нет сведений/)).toBeInTheDocument();
    expect(within(lifecycle).queryByText(/Клиент А/)).toBeNull();
    fireEvent.click(screen.getByText('Пригласить директора'));
    expect(screen.getByLabelText('Аккаунт приглашения')).toHaveValue('3');
    expect(screen.getByLabelText('Компания приглашения')).toHaveValue('32');
    expect(global.fetch.mock.calls.some(([,o])=>o?.method==='POST')).toBe(false);
  });

  test('returning to another client through the directory leaves no previous invite or company draft visible', async () => {
    await open();
    fireEvent.click(screen.getByText('Пригласить директора'));
    fireEvent.change(screen.getByPlaceholderText('Имя / должность'),{target:{value:'Директор А'}});
    fireEvent.click(screen.getByText('К сводке клиента'));
    fireEvent.click(screen.getByText('Добавить компанию в этот аккаунт'));
    fireEvent.change(screen.getByPlaceholderText(/Компания \/ юрлицо/),{target:{value:'Компания А'}});
    fireEvent.click(screen.getByText('К сводке клиента'));
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'100032'}});
    fireEvent.click(screen.getByRole('button',{name:/ИНН 100032/}));
    fireEvent.click(screen.getByText('Открыть карточку компании'));
    expect(screen.queryByDisplayValue('Компания А')).toBeNull();
    fireEvent.click(screen.getByText('К сводке клиента'));
    fireEvent.click(screen.getByText('Сотрудники'));
    expect(screen.queryByDisplayValue('Директор А')).toBeNull();
    fireEvent.click(screen.getByText('+ Пригласить'));
    expect(screen.getByLabelText('Компания приглашения')).toHaveValue('32');
    expect(screen.getByPlaceholderText('Имя / должность')).toHaveValue('');
    expect(screen.getByLabelText('Роль приглашения')).toHaveValue('');
    fireEvent.click(screen.getByText('Показать все компании'));
    expect(screen.getByText('Показаны пользователи всех клиентских компаний')).toBeInTheDocument();
    expect(screen.queryByLabelText('Компания приглашения')).toBeNull();
    expect(global.fetch.mock.calls.some(([,o])=>o?.method==='POST')).toBe(false);
  });
});
