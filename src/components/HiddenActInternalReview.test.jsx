import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {buildComputedNotifications} from '../utils/notificationUtils';
import HiddenActInternalReview from './HiddenActInternalReview';

const act = {id: 12, projectName: 'Школа', actNumber: 'А-10', workName: 'Изоляция',
  internalReview: {companyId: 5, nextRole: 'технадзор', version: 'a1', complete: false, roomName: 'Зал 101'}};
const oldFetch = global.fetch;
afterEach(() => {global.fetch = oldFetch;});

test('a returned act requires a reason and sends no signature fields', async () => {
  const update = jest.fn();
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({
    internalReview: {...act.internalReview, version: 'a2', nextRole: 'прораб'},
  })}));
  render(<HiddenActInternalReview C={{}} act={act} userRole="технадзор" setHiddenActs={update}/>);
  expect(screen.getByText(/Зал 101/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('На доработку'));
  const submit = screen.getByText('Вернуть прорабу');
  expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Причина возврата'), {target: {value: 'Сверить схему'}});
  fireEvent.click(submit);
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  const [url, options] = global.fetch.mock.calls[0];
  expect(url.endsWith('/hidden-works-acts/12/internal-review')).toBe(true);
  expect(options.headers['X-Company-Id']).toBe('5');
  expect(JSON.parse(options.body)).toEqual({decision: 'return', reason: 'Сверить схему', version: 'a1'});
  const newer = {...act, internalReview: {...act.internalReview, version: 'a3'}};
  const [result, untouched] = update.mock.calls[0][0]([act, newer]);
  expect(result.internalReview.nextRole).toBe('прораб');
  expect(untouched).toBe(newer);
});

test('other roles cannot approve early and only the next reviewer is notified', () => {
  render(<HiddenActInternalReview C={{}} act={act} userRole="директор" />);
  expect(screen.queryByText('Согласовать')).toBeNull();
  const notices = role => buildComputedNotifications({user: {role, projectName: 'Школа'}, hiddenActs: [act]})
    .filter(x => x.type === 'aosr');
  expect(notices('технадзор').map(x => x.title)).toEqual(['АОСР ждёт согласования']);
  expect(notices('главный_инженер')).toEqual([]);
  expect(notices('директор')).toEqual([]);
});

test('a stale response is explained without replacing the current act', async () => {
  const update = jest.fn();
  global.fetch = jest.fn(async () => ({ok: false, json: async () => ({detail: 'Обновите список'})}));
  render(<HiddenActInternalReview C={{}} act={act} userRole="технадзор" setHiddenActs={update}/>);
  fireEvent.click(screen.getByText('Согласовать'));
  expect((await screen.findByRole('alert')).textContent).toBe('Обновите список');
  expect(update).not.toHaveBeenCalled();
});
