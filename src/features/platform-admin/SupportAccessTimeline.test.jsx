import {act, render, screen, within} from '@testing-library/react';
import SupportDataAccessPanel from './SupportDataAccessPanel';
import SupportDataAccessNotice from './SupportDataAccessNotice';

const originalFetch = global.fetch;
const start = Date.parse('2026-12-25T08:00:00Z');
const first = {
  id: 11, actorUserId: 5, actorName: 'Специалист А', reason: 'Проверка формы',
  companyId: 4, companyName: 'Пример', status: 'active', accessMode: 'read',
  openedAt: '2026-12-25T10:58:00+03:00', expiresAt: '2026-12-25T11:00:02+03:00',
};
const second = {...first, id: 12, reason: 'Второй запрос', expiresAt: '2026-12-25T08:00:04Z'};
const closed = {...first, id: 13, reason: 'Предыдущая заявка', status: 'closed', closedAt: '2026-12-25T07:59:00Z'};

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(start);
});
afterEach(() => {
  jest.useRealTimers();
  global.fetch = originalFetch;
});

test('сроки заканчиваются раздельно, история и журнал запросов остаются без отправки команд', async () => {
  const fetchJson = jest.fn(async () => ({
    active: [first, second], history: [closed], requests: [{id: 1, path: '/example', method: 'GET'}],
  }));
  const sendJson = jest.fn();
  render(<SupportDataAccessPanel user={{id: 5}} fetchJson={fetchJson} sendJson={sendJson}/>);
  await act(async () => { jest.advanceTimersByTime(0); });
  expect(screen.getByText('Активные сессии (2)')).toBeInTheDocument();
  act(() => jest.advanceTimersByTime(1999));
  expect(screen.getAllByRole('article')).toHaveLength(2);
  act(() => jest.advanceTimersByTime(1));
  expect(screen.getByText('Активные сессии (1)')).toBeInTheDocument();
  expect(within(screen.getByRole('article')).getByText('Второй запрос')).toBeInTheDocument();
  expect(screen.getByText(/Проверка формы/)).toBeInTheDocument();
  expect(screen.getByText(/Предыдущая заявка/)).toBeInTheDocument();
  act(() => jest.advanceTimersByTime(2000));
  expect(screen.getByText('Активных сессий нет.')).toBeInTheDocument();
  expect(screen.getAllByText('срок истёк')).toHaveLength(2);
  expect(screen.getByText(/GET .*example/)).toBeInTheDocument();
  expect(fetchJson).toHaveBeenCalledTimes(1);
  expect(sendJson).not.toHaveBeenCalled();
});

test('возврат к вкладке после паузы пересчитывает срок, закрытая запись сервера приоритетна', async () => {
  const fetchJson = jest.fn(async () => ({active: [first, second], history: [{...closed, id: 12}]}));
  render(<SupportDataAccessPanel user={{id: 5}} fetchJson={fetchJson} />);
  await act(async () => { jest.advanceTimersByTime(0); });
  expect(screen.getByText('Активные сессии (1)')).toBeInTheDocument();
  jest.setSystemTime(start + 5000);
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(screen.getByText('Активных сессий нет.')).toBeInTheDocument();
  expect(screen.getByText('закрыта')).toBeInTheDocument();
  expect(screen.getByText('срок истёк')).toBeInTheDocument();
});

test('директор видит завершение до следующего опроса и одну запись после обновления', async () => {
  const reply = body => ({ok: true, json: async () => body});
  global.fetch = jest.fn().mockResolvedValueOnce(reply({active: [first]}))
    .mockResolvedValueOnce(reply({history: [{...first, status: 'expired'}]}));
  const user = {id: 7, role: 'директор'};
  const {rerender} = render(<SupportDataAccessNotice user={user} companyContext={{mode:'company',selectedCompanyId:4}}/>);
  await act(async () => { jest.advanceTimersByTime(0); });
  expect(screen.getByRole('status')).toBeInTheDocument();
  act(() => jest.advanceTimersByTime(2000));
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText(/Проверка формы/)).toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledTimes(1);
  await act(async () => { jest.advanceTimersByTime(28000); });
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByText(/срок истёк/)).toBeInTheDocument();
  global.fetch.mockImplementation(() => new Promise(() => {}));
  rerender(<SupportDataAccessNotice user={user} companyContext={{mode:'company',selectedCompanyId:9}}/>);
  expect(screen.queryByText(/Проверка формы/)).toBeNull();
});
