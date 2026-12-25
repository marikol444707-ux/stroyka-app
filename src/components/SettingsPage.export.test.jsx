import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import SettingsPage from './SettingsPage';

jest.mock('./SitePricingSettingsPanel', () => () => null);
jest.mock('../features/client-account/ClientContractsReadOnlyPanel', () => () => null);

const props = (role) => ({
  API: '', C: {text:'#111', textSec:'#666'}, btnB:{}, btnG:{}, btnO:{}, btnR:{}, card:{}, inp:{},
  selectedCompanyId: 10, companyDocuments: [], companyReqForm:{}, companyRequisites:{},
  newCompanyDoc:{name:'', docType:'Устав', expiresAt:'', fileUrl:''},
  settingsTab:'requisites', showForm:false, user:{role},
  loadAll:jest.fn(), setNewCompanyDoc:jest.fn(), setShowForm:jest.fn(),
  setShowPhotoModal:jest.fn(), setSettingsTab:jest.fn(), uploadPhoto:jest.fn(),
  saveCompanyRequisites:jest.fn(), setCompanyReqForm:jest.fn(), setCompanyRequisites:jest.fn(),
});

beforeEach(() => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({items: []})}));
});

test('the director sees the company export entry in settings', () => {
  render(<SettingsPage {...props('директор')} />);
  expect(screen.getByRole('button', {name: 'Выгрузить все данные компании'})).toBeEnabled();
});

test('other roles do not see the company export entry', () => {
  render(<SettingsPage {...props('бухгалтер')} />);
  expect(screen.queryByRole('button', {name: 'Выгрузить все данные компании'})).toBeNull();
});

test('partial requisites do not look complete',()=>{
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({items:[]})}));
  render(<SettingsPage {...props('директор')} companyRequisites={{fullName:'Пример'}}/>);
  expect(screen.queryByText(/Реквизиты компании сохранены/)).toBeNull();
  expect(screen.getByText(/Не заполнены/)).toHaveTextContent('ИНН');
});

const maxMessage = {id: 44, title: 'Поставка', recipient: 'Получатель', ready: true, canRetry: true, version: '2026-12-13T10:00:00', status:'sending', attempts:1, entityId:8};
function maxQueue() {
  global.fetch = jest.fn(async (url, options={}) => {
    if (String(url).endsWith('/max-review')) return {ok:true, json:async () => ({items:[maxMessage]})};
    if (String(url).endsWith('/max-review/44') && options.method==='POST') {
      return {ok:true, json:async () => ({id:44,status:'queued',attempts:1,entityId:8,history:[{description:'Повтор MAX после проверки'}],duplicateTask:false})};
    }
    if (String(url).endsWith('/max-review/44')) {
      return {ok:true, json:async () => ({...maxMessage, status: global.fetch.mock.calls.some(call=>call[1]?.method==='POST')?'queued':'sending',
        history: global.fetch.mock.calls.some(call=>call[1]?.method==='POST')?[{description:'Повтор MAX после проверки'}]:[]})};
    }
    return {ok:true, json:async () => ({items:[]})};
  });
}

test('повтор MAX требует сверки и привязан к показанной попытке и компании', async () => {
  maxQueue();
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    const view = render(<SettingsPage {...props('директор')} />);
    fireEvent.click(screen.getByText('Проверить отправки'));
    const retry = await screen.findByText('Отправить повторно');
    expect(screen.getByText(/13.12.2026 13:00/)).toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(()=>expect(global.fetch.mock.calls.some(([url]) => String(url).endsWith('/max-review/44'))).toBe(true));
    expect(global.fetch.mock.calls.some(([url, options]) => String(url).endsWith('/max-review/44') && options?.method==='POST')).toBe(false);
    fireEvent.click(await screen.findByText('Отправить повторно'));
    expect(await screen.findByText(/Задача остаётся одна/)).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith('/messenger-outbox/max-review/44',expect.objectContaining({
      method:'POST', headers:expect.objectContaining({'X-Company-Id':'10'}),
      body:JSON.stringify({decision:'retry',confirmed:true,version:maxMessage.version}),
    }));
    expect(screen.getByText('Повтор MAX после проверки')).toBeInTheDocument();
    view.rerender(<SettingsPage {...props('директор')} selectedCompanyId={11} />);
    expect(screen.queryByText(/Задача остаётся одна/)).toBeNull();
  } finally { confirm.mockRestore(); }
});

test('режим просмотра администратора позволяет только проверять отправки', async () => {
  maxQueue();
  const view = render(<SettingsPage {...props('директор')}
    user={{role:'директор',platformRole:'platform_admin',supportDataSession:{id:7,accessMode:'read'}}} />);
  fireEvent.click(screen.getByText('Проверить отправки'));
  expect(await screen.findByText(/№44/)).toBeInTheDocument();
  expect(screen.queryByText('Отправить повторно')).toBeNull();
  expect(screen.queryByText('Доставлено')).toBeNull();
  view.rerender(<SettingsPage {...props('прораб')} />);
  expect(screen.queryByText('Проверить отправки')).toBeNull();
});

test('зам может проверить MAX без разрешения на выгрузку компании',async()=>{
 maxQueue();
 render(<SettingsPage {...props('зам_директора')} />);
 expect(screen.queryByText('Выгрузить все данные компании')).toBeNull();
 fireEvent.click(screen.getByText('Проверить отправки'));
 expect(await screen.findByText('Отправить повторно')).toBeEnabled();
});

jest.mock('../utils/actionDialogs', () => ({
  ...jest.requireActual('../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
