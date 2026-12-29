import { fireEvent, render, screen, within } from '@testing-library/react';
import SystemOwnerCabinet from './SystemOwnerCabinet';
import { OWNER_SECTIONS } from './ownerSections';

const orig = global.fetch;
afterEach(() => { global.fetch = orig; });

const companies = [
  {id:1, name:'Система', active:true, platform_account_id:1},
  {id:21, name:'Юг', inn:'100021', platform_account_id:2, platform_account_name:'Строитель',
    plan:'starter', monthly_fee:19900, users_active_count:2, active:true, max_users:10, max_projects:3,
    ai_feature_state:'enabled', users_by_role:[{role:'директор', active:1, total:1}]},
  {id:22, name:'Север', inn:'100022', platform_account_id:2, platform_account_name:'Строитель',
    plan:'starter', monthly_fee:19900, users_active_count:1, active:true, max_users:null, max_projects:null,
    ai_feature_state:'disabled', users_by_role:[{role:'директор', active:1, total:1},{role:'бухгалтер', active:1, total:1}]},
  {id:25, name:'Учебная', is_demo:true, active:true, platform_account_id:5},
];

async function start(role='system_owner') {
  global.fetch = jest.fn(async url => ({
    ok:true,
    json:async () => ({
      '/system/dashboard':{activeAccounts:1, activeCompanies:2, monthRevenue:1500, yearRevenue:9000, marketingEditor:false},
      '/system/companies':companies,
      '/system/tariffs':[{id:'starter', name:'Старт', monthlyFee:19900, maxUsers:10, maxProjects:3, ocrPages:200}],
      '/system/company-features/jev':{companies:[
        {companyId:21, companyName:'Юг', enabled:true, monthlyFee:'1300', companyActive:true, inn:'100021'},
        {companyId:22, companyName:'Север', enabled:false, monthlyFee:'0', companyActive:true, inn:'100022'},
      ]},
      '/system/audit-log?limit=80':[{
        id:7, actor_name:'Владелец', action:'support_session_opened', entity_name:'Юг',
        company_id:21, created_at:'2026-12-26T09:00:00Z',
        details:{reason:'Разобрать приглашение', status:'opened'},
      }],
      '/system/followups?status=active&limit=200':[{
        id:3, title:'Позвонить клиенту', companyName:'Юг', sourceLabel:'оплата', channelLabel:'звонок',
        dueDate:'2026-12-27', responsibleName:'Ирина', status:'open', statusLabel:'открыта',
      }],
      '/health':{service:'stroyka-backend',ok:true,version:'test123',db:{ok:true,latencyMs:7}},
      '/system/service':{ok:true,jobs:{available:true,queued:2,running:1,failed:0,succeeded:8},
        restore:{checked:true,ok:true,checkedAt:'2026-12-26T08:00:00Z',dumpName:'night.dump',result:'Проверка копии пройдена'}},
    }[url] || []),
  }));
  render(<SystemOwnerCabinet API="" user={{role, id:9, name:'Проверка'}} C={{}} badge={()=>({})} card={{}} btnG={{}} />);
  await screen.findByText('🏢 Активные компании');
}

test('six platform sections keep original entries and stay separate from company work', async () => {
  await start();
  const menu = screen.getByRole('navigation', {name:'Разделы кабинета платформы'});
  expect(within(menu).getAllByRole('group').map(group => group.getAttribute('aria-label'))).toEqual(
    OWNER_SECTIONS.map(([title]) => title),
  );
  expect(screen.queryByText('Снабжение')).toBeNull();
  expect(screen.getByText(/Сводка клиентов совпадает со списком компаний: 2 клиентских компаний/)).toBeInTheDocument();
  fireEvent.click(within(menu).getByRole('button', {name:'💼 Тарифы'}));
  expect(screen.getByText(/Продление подписки учитывается один раз/)).toBeInTheDocument();
  expect(screen.getByText(/Выручка платформы/)).toBeInTheDocument();
  fireEvent.click(within(menu).getByRole('button', {name:'📞 Задачи'}));
  expect(await screen.findByText(/Ответственный: Ирина/)).toBeInTheDocument();
  const task = screen.getByRole('article', {name:'Позвонить клиенту'});
  expect(within(task).getByText('27.12.2026')).toHaveAttribute('datetime', '2026-12-27');
  fireEvent.click(within(menu).getByRole('button', {name:'ИИ компаний'}));
  expect(screen.getByRole('heading', {name:'ИИ компаний'})).toBeInTheDocument();
  expect(screen.getByText(/Юг · ID 21/)).toBeInTheDocument();
  expect(screen.getByText(/Север · ID 22/)).toBeInTheDocument();
  expect(screen.queryByText(/Учебная/)).toBeNull();
  expect(screen.getByText(/Помощник отключён. Ручные операции компании не блокируются./)).toBeInTheDocument();
  expect(screen.getAllByText('без ограничения').length).toBeGreaterThanOrEqual(2);
  fireEvent.click(within(menu).getByRole('button', {name:'🧾 Журнал'}));
  expect(await screen.findByText(/Автор: Владелец/)).toBeInTheDocument();
  expect(screen.getByText(/Основание: Разобрать приглашение/)).toBeInTheDocument();
  expect(screen.getByText(/Итог: opened/)).toBeInTheDocument();
  fireEvent.click(within(menu).getByRole('button', {name:'🔧 Система'}));
  expect(await screen.findByText('night.dump')).toBeInTheDocument();
  expect(screen.getByText('Проверка копии пройдена')).toBeInTheDocument();
});

test('unavailable company registry does not claim a matching zero summary', async () => {
  global.fetch = jest.fn(async url => ({
    ok: url !== '/system/companies',
    json: async () => ({
      '/system/dashboard':{activeAccounts:1, activeCompanies:4, monthRevenue:1500, yearRevenue:9000, marketingEditor:false},
      '/system/tariffs':[{id:'starter', name:'Старт', monthlyFee:19900, maxUsers:10, maxProjects:3, ocrPages:200}],
      '/system/company-features/jev':{companies:[
        {companyId:21, companyName:'Юг', enabled:true, monthlyFee:'1300', companyActive:true, inn:'100021'},
      ]},
      '/health':{service:'stroyka-backend',ok:true,version:'test123',db:{ok:true,latencyMs:7}},
      '/system/service':{ok:true,jobs:{available:true,queued:2,running:1,failed:0,succeeded:8},
        restore:{checked:true,ok:true,checkedAt:'2026-12-26T08:00:00Z',dumpName:'night.dump',result:'Проверка копии пройдена'}},
    }[url] || []),
  }));
  render(<SystemOwnerCabinet API="" user={{role:'system_owner', id:9, name:'Проверка'}} C={{}} badge={()=>({})} card={{}} btnG={{}} />);
  expect(await screen.findByText('🏢 Активные компании')).toBeInTheDocument();
  expect(screen.getByText('Реестр компаний пока недоступен')).toBeInTheDocument();
  expect(screen.getByText('Сводка по списку компаний пока недоступна: реестр компаний не загрузился.')).toBeInTheDocument();
  expect(screen.queryByText(/Сводка клиентов совпадает со списком компаний/)).toBeNull();
  expect(screen.queryByText(/0 клиентских компаний/)).toBeNull();
  expect(screen.getByText('🏢 Активные компании').parentElement).toHaveTextContent('4');
  expect(screen.getByText('🧭 Клиентские аккаунты').parentElement).toHaveTextContent('нет сведений');
  expect(screen.getByText('🏢 Компании клиентов').parentElement).toHaveTextContent('нет сведений');
  expect(screen.getByText('🔌 Подключения').parentElement).toHaveTextContent('нет сведений');
});

test('support sees six sections without billing writes or team control', async () => {
  await start('platform_support');
  const menu = screen.getByRole('navigation');
  expect(within(menu).getByRole('group', {name:'Поддержка'})).toBeInTheDocument();
  expect(within(menu).queryByRole('button', {name:/Платежи/})).toBeNull();
  expect(within(menu).queryByRole('button', {name:/Команда/})).toBeNull();
  fireEvent.click(within(menu).getByRole('button', {name:'ИИ компаний'}));
  expect(screen.getByText(/Для каждой клиентской компании видны роли/)).toBeInTheDocument();
  fireEvent.click(within(menu).getByRole('button', {name:'📊 Дашборд'}));
  expect(screen.getByText(/подключений поиска заказов нет сведений/)).toBeInTheDocument();
  expect(screen.queryByText(/подключений поиска заказов 0/)).toBeNull();
});
