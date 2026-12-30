import {render, screen} from '@testing-library/react';
import SupportAccessPanel from '../platform-admin/SupportAccessPanel';
import SupportWorkspace from './SupportWorkspace';

const originalFetch = global.fetch;
afterEach(()=>{global.fetch=originalFetch;});

test.each([
  ['2026-12-31T21:01:02Z','01.01.2027 00:01:02 МСК'],
  ['2027-01-01T02:01:02+05:00','01.01.2027 00:01:02 МСК'],
  [null,'нет данных'],
  ['invalid','нет данных'],
])('срок одного обращения совпадает у администратора и поддержки — %s',async(expiresAt,expected)=>{
  const grant = {
    id:'demo',companyId:2,companyName:'Учебная',ticketId:9,assigneeId:4,assigneeName:'Поддержка',
    expiresAt,history:[{action:'listed',actor_id:4,created_at:'2026-12-31T20:59:59.123456Z'}],
    denials:[{actor_id:4,created_at:'2027-01-01T04:05:06+03:00'}],
  };
  global.fetch=jest.fn(async url=>({ok:true,json:async()=>({
    items:url.endsWith('/support-assignees')?[]:[grant],hasMore:false,
  })}));
  render(<>
    <SupportAccessPanel prefix="/system/companies/2" ticketId={9}/>
    <SupportWorkspace API=""/>
  </>);
  expect(await screen.findByText('До '+expected)).toBeInTheDocument();
  expect(await screen.findByText('Доступ до '+expected)).toBeInTheDocument();
  expect(screen.getByText(/Показано в списке/)).toHaveTextContent('31.12.2026 23:59:59 МСК');
  expect(screen.getByText(/В доступе отказано/)).toHaveTextContent('01.01.2027 04:05:06 МСК');
  expect(document.body).not.toHaveTextContent(/Invalid Date|1970/);
  expect(fetch.mock.calls.every(([,options])=>!options?.method || options.method==='GET')).toBe(true);
});
