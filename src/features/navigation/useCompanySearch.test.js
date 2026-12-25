import {renderHook, waitFor} from '@testing-library/react';
import useCompanySearch from './useCompanySearch';

const json = (items) => Promise.resolve({ok: true, json: async () => items});

test('company search drops the previous company result and asks again', async () => {
  const fetchMock = jest.fn()
    .mockImplementationOnce(() => json([{id: 1, title: 'Старая компания', page: 'projects'}]))
    .mockImplementationOnce(() => json([{id: 2, title: 'Новая компания', page: 'projects'}]));
  global.fetch = fetchMock;
  const user = {id: 7, role: 'директор'};
  const {result, rerender} = renderHook(
    ({company}) => useCompanySearch('/api', user, {mode: 'company', selectedCompanyId: company, selectedCompany: {role: 'директор'}}, 'уч', true, []),
    {initialProps: {company: 3}},
  );
  await waitFor(() => expect(result.current.rows.map(row => row.title)).toEqual(['Старая компания']));
  rerender({company: 8});
  expect(result.current.rows.map(row => row.title)).toEqual([]);
  await waitFor(() => expect(result.current.rows.map(row => row.title)).toEqual(['Новая компания']));
  expect(fetchMock.mock.calls[1][1].headers['X-Company-Id']).toBe('8');
});
