import React from 'react';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import MasterDocumentsPage from './MasterDocumentsPage';
import { buildPerformerContractHtml } from '../utils/contractTemplates';

const renderPage = (overrides = {}) => {
  const buildContractContent = jest.fn(() => '<p>Договор мастера</p>');
  const showPreview = jest.fn();
  const ownProfile = {
    userId: 17,
    fullName: 'Иванов Иван Иванович',
    inn: '123456789012',
  };
  const contractItems = [{
    contractId: 91,
    name: 'Штукатурка стен',
    unit: 'м²',
    quantity: 10,
    priceBrigade: 500,
    priceSmeta: 9900,
  }];

  render(
    <MasterDocumentsPage
      API="/api"
      C={{
        text: '#111', textSec: '#333', textMuted: '#777', bg: '#fff', border: '#ddd',
        success: '#080', successLight: '#efe', successBorder: '#8c8',
        info: '#057', infoLight: '#eef', infoBorder: '#9bd',
      }}
      btnB={{}}
      btnG={{}}
      btnO={{}}
      buildActContent={jest.fn()}
      buildContractContent={buildContractContent}
      buildHiddenActContent={jest.fn()}
      card={{}}
      doPrint={jest.fn()}
      hiddenActs={[]}
      masterProfile={ownProfile}
      masterProfiles={[]}
      myActs={[]}
      myContract={{
        id: 91,
        contractNumber: 'Д-17',
        contractType: 'ГПХ',
        project: 'Лицей',
      }}
      myContractItems={contractItems}
      myTools={[]}
      pdConsents={[]}
      PD_CONSENT_TEXT={jest.fn(() => '<p>Согласие</p>')}
      refreshData={jest.fn()}
      setEditingHiddenAct={jest.fn()}
      setHiddenActs={jest.fn()}
      showPreview={showPreview}
      uploadPhoto={jest.fn()}
      user={{id: 17, name: 'Иванов Иван Иванович', role: 'мастер'}}
      {...overrides}
    />,
  );

  return {buildContractContent, contractItems, ownProfile, showPreview};
};

test('opens the master contract with the separately loaded own profile', () => {
  const {buildContractContent, contractItems, ownProfile, showPreview} = renderPage();
  const contractCard = screen.getByText(/Договор № Д-17/).parentElement;

  fireEvent.click(within(contractCard).getByRole('button', {name: 'Просмотр'}));

  expect(buildContractContent).toHaveBeenCalledWith(
    ownProfile,
    expect.objectContaining({contractNumber: 'Д-17', project: 'Лицей'}),
    contractItems,
  );
  expect(showPreview).toHaveBeenCalledWith('<p>Договор мастера</p>', 'Договор');
});

test('opens the contract while the own profile is still unavailable', () => {
  const {buildContractContent, contractItems, showPreview} = renderPage({
    masterProfile: null,
    masterProfiles: [],
  });
  const contractCard = screen.getByText(/Договор № Д-17/).parentElement;

  fireEvent.click(within(contractCard).getByRole('button', {name: 'Просмотр'}));

  expect(buildContractContent).toHaveBeenCalledWith(
    null,
    expect.objectContaining({contractNumber: 'Д-17'}),
    contractItems,
  );
  expect(showPreview).toHaveBeenCalledWith('<p>Договор мастера</p>', 'Договор');
});

test('rejects a stale own profile and uses the matching directory profile', () => {
  const matchingProfile = {user_id: '17', fullName: 'Иванов Иван Иванович'};
  const {buildContractContent, contractItems} = renderPage({
    masterProfile: {userId: 99, fullName: 'Профиль другого пользователя'},
    masterProfiles: [matchingProfile],
  });
  const contractCard = screen.getByText(/Договор № Д-17/).parentElement;

  fireEvent.click(within(contractCard).getByRole('button', {name: 'Просмотр'}));

  expect(buildContractContent).toHaveBeenCalledWith(
    matchingProfile,
    expect.objectContaining({contractNumber: 'Д-17'}),
    contractItems,
  );
});

test('renders the brigade rate and line total in the opened contract', () => {
  const {showPreview} = renderPage({
    buildContractContent: (profile, contract, items) => buildPerformerContractHtml({
      company: 'ООО Заказчик',
      performer: profile,
      contract,
      items,
    }),
  });
  const contractCard = screen.getByText(/Договор № Д-17/).parentElement;

  fireEvent.click(within(contractCard).getByRole('button', {name: 'Просмотр'}));

  const html = showPreview.mock.calls[0][0];
  expect(html).toContain('<th>Цена</th>');
  expect(html).toContain('Штукатурка стен');
  expect(html).toMatch(/>500,00</);
  expect(html).toMatch(/>5(?:\s|&nbsp;| )*000,00</);
  expect(html).not.toContain('9 900');
  expect(html).not.toContain('99 000');
});


describe('consent upload failures', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });
  test.each(['upload', 'save'])('keeps the consent unconfirmed after %s failure', async stage => {
    const uploadPhoto = jest.fn().mockResolvedValue(stage === 'upload' ? '' : '/tenant-files/7/content');
    const refreshData = jest.fn();
    global.fetch = jest.fn().mockResolvedValue({ok: false, json: async () => ({detail: 'Нет доступа'})});
    renderPage({uploadPhoto, refreshData});
    fireEvent.change(document.querySelector('input[type=file]'), {
      target: {files: [new File(['scan'], 'consent.png', {type: 'image/png'})]},
    });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(stage === 'upload' ? 'Не удалось загрузить скан' : 'Нет доступа'));
    expect(refreshData).not.toHaveBeenCalled();
    if (stage === 'upload') {
      expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining('/pd-consents'), expect.anything());
    }
    expect(screen.queryByText('Скан загружен')).not.toBeInTheDocument();
  });
});

test('unallocated tool cost is not subtracted from every saved act of the worker',()=>{
  renderPage({myActs:[{id:701,project:'Объект',status:'Подписан',totalAmount:10000,paidAmount:0,remainingAmount:10000},
    {id:702,project:'Объект',status:'Подписан',totalAmount:10000,paidAmount:0,remainingAmount:10000}],
    myTools:[{id:10,cost:1000,issueType:'В счёт зарплаты'}]});
  const texts=screen.getAllByText(/^Остаток:/).map(node=>{
    const match=node.textContent.replace(/[\s\u00a0\u202f]/g,'').match(/-?\d+(?:,\d+)?/);
    return match ? Number(match[0].replace(',', '.')) : NaN;
  });
  expect(texts).toEqual([10000,10000]);
});

test('календарные периоды актов не сдвигаются и предпросмотр получает исходный документ', () => {
  const daily = {id: 10, project: 'Монтаж', sourceType: 'daily_work', periodStart: '2026-12-31', periodEnd: '2026-12-31'};
  const monthly = {id: 11, project: 'Отделка', periodStart: '2026-12-31', periodEnd: '2027-01-03'};
  const buildActContent = jest.fn(() => 'Проверка');
  const {showPreview} = renderPage({myActs: [daily, monthly], buildActContent});
  expect(screen.getByText('Монтаж · 31.12.2026')).toBeVisible();
  const period = screen.getByText('Отделка · 31.12.2026 — 03.01.2027');
  fireEvent.click(within(period.parentElement.parentElement).getByRole('button', {name: 'Просмотреть документ'}));
  expect(buildActContent).toHaveBeenCalledWith(monthly);
  expect(showPreview).toHaveBeenCalledWith('Проверка', 'Акт');
});

test('при неполном периоде акта видна только известная граница', () => {
  renderPage({myActs: [
    {id: 11, project: 'А', periodStart: '29.02.2028'},
    {id: 12, project: 'Б', periodEnd: '2026-12-31'},
    {id: 13, project: 'В', periodEnd: null},
  ]});
  expect(screen.getByText('А · с 29.02.2028')).toBeVisible();
  expect(screen.getByText('Б · по 31.12.2026')).toBeVisible();
  expect(screen.getByText('В · период не указан')).toBeVisible();
});

test('дата работ совпадает в карточке АОСР и при просмотре перед подписью', () => {
  const act = {id: 8, actNumber: 'А-2026-10-01', brigade:'Бригада', workDate:'2027-01-01', workName:'Узел'};
  const setEditingHiddenAct = jest.fn();
  renderPage({user:{id:17,name:'Бригада'}, hiddenActs:[act, {...act, id:9, brigade:'Другая', workName:'Скрытая строка'}],
    editingHiddenAct:act, setEditingHiddenAct});
  expect(screen.getAllByText(/01\.01\.2027/)).toHaveLength(2);
  expect(screen.queryByText(/Скрытая строка/)).not.toBeInTheDocument();
  expect(screen.getByText('А-2026-10-01 · Узел')).toBeVisible();
  fireEvent.click(screen.getByRole('button', {name:'Закрыть'}));
  expect(setEditingHiddenAct).toHaveBeenCalledWith(null);
});
