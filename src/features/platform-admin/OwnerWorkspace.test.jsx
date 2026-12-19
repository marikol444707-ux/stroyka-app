import { fireEvent, render, screen, within } from '@testing-library/react';
import SystemOwnerCabinet from './SystemOwnerCabinet';

const orig = global.fetch;
afterEach(() => { global.fetch = orig; });
const companies = [21,22].map(id => ({
  id, name:'Юг', inn:'1000'+id, platform_account_id:2, platform_account_name:'Строитель',
  plan:'starter', monthly_fee:19900, users_active_count:2, active:true,
}));
async function start(role='system_owner', feature={}) {
  global.fetch = jest.fn(async url => ({
    ok:true, json:async () => ({
      '/system/dashboard':{},
      '/system/companies':companies,
      '/system/company-features/jev':{companies:companies.map(c => ({
        companyId:c.id, companyName:c.name, enabled:c.id===21, monthlyFee:'1300', companyActive:true, inn:c.inn, ...feature,
      }))},
      '/health':{service:'stroyka-backend',ok:true,version:'test123',db:{ok:true,latencyMs:7}},
    }[url] || []),
  }));
  render(<SystemOwnerCabinet API="" user={{role, id:9, name:'Проверка'}} C={{}} badge={()=>({})} card={{}} btnG={{}} />);
  await screen.findByText('🏢 Активные компании');
}
function findCompany() {
  fireEvent.change(screen.getByRole('searchbox'), {target:{value:'100021'}});
  fireEvent.click(screen.getByRole('button', {name:/ИНН 100021/}));
}
test('owner groups all tools and drills into one exact company including JEV', async () => {
  await start();
  const menu = screen.getByRole('navigation');
  expect(within(menu).getAllByRole('group')).toHaveLength(5);
  expect(within(menu).getAllByRole('button', {pressed:false})).toHaveLength(14);
  findCompany();
  expect(screen.getByText('Включён')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Управлять подключениями'));
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(screen.queryByText(/100022/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Показать все компании'));
  expect(screen.getAllByRole('article')).toHaveLength(2);
});
test('support cannot issue invoices or change products from shortcuts', async () => {
  await start('platform_support');
  findCompany();
  expect(screen.queryByText('Счёт за тариф')).not.toBeInTheDocument();
  expect(screen.queryByText('Управлять подключениями')).not.toBeInTheDocument();
  expect(global.fetch.mock.calls.some(([url])=>url.includes('/company-features/'))).toBe(false);
});
test('reports live health and a failed retry clears the previous result', async () => {
  await start();
  fireEvent.click(screen.getByRole('button',{name:/Система/}));
  expect(await screen.findByText('test123')).toBeInTheDocument();
  global.fetch.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByText('Проверить ещё раз'));
  expect(await screen.findByText('Не удалось проверить сервис')).toBeInTheDocument();
  expect(screen.queryByText('test123')).toBeNull();
});

test('an expired paid service does not appear enabled or show a second monthly charge', async () => {
  await start('system_owner', {invoiceManaged:true, available:false});
  findCompany();
  expect(screen.getByText('Отключён')).toBeInTheDocument();
  expect(screen.getByText('По сроку оплаты услуги')).toBeInTheDocument();
  expect(screen.getAllByText(/в месяц$/)).toHaveLength(1);
});
