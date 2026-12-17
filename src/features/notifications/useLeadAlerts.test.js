import {act, renderHook, waitFor} from '@testing-library/react';
import {useLeadAlerts} from './useLeadAlerts';

const fetchOriginal = global.fetch;
afterEach(() => { global.fetch = fetchOriginal; });
const context = {mode:'company', selectedCompanyId:2};
const lead = {companyId:2, id:7, name:'Заявка', stage:'Новый'};
const response = {ok:true, json:async () => [lead, {...lead,companyId:3}]};

test.each(['директор','зам_директора','менеджер_crm'])('%s видит новые лиды до открытия CRM',async role => {
  global.fetch = jest.fn().mockResolvedValue(response);
  const {result,rerender} = renderHook(ctx => useLeadAlerts('',{id:4,role},ctx,false),{initialProps:context});
  await waitFor(() => expect(result.current).toEqual([lead]));
  expect(global.fetch).toHaveBeenCalledWith('/crm/lead-summaries?notifications_only=true',
    expect.objectContaining({headers:{'X-Company-Id':'2','X-Company-Mode':'company'}}));
  rerender({...context,selectedCompany:{role:'прораб'}});
  expect(result.current).toEqual([]);
  rerender({...context,mode:'all_companies'});
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('устаревший ответ после смены компании не попадает в уведомления',async () => {
  let finish;
  global.fetch = jest.fn().mockReturnValueOnce(new Promise(resolve => {finish = resolve;}))
    .mockResolvedValue({ok:false});
  const {result,rerender} = renderHook(ctx => useLeadAlerts('',{id:4,role:'директор'},ctx,true),{initialProps:context});
  rerender({...context,selectedCompanyId:3});
  await act(async () => {finish(response);});
  expect(result.current).toEqual([]);
});
