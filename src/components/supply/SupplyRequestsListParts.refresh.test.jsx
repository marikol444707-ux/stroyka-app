import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SuppliersPage from '../SuppliersPage';
import { OffersBlock } from './SupplyRequestsListParts';

const offer = { id: 7, requestId: 1, supplierId: 3, status: 'Получено', pricePerUnit: 10, totalPrice: 20 };
const props = { API: '/api', C: {}, badge: () => ({}), request: { id: 1, companyId: 2 },
  user: { id: 8 }, companyContext: { selectedCompanyId: 2 }, supplierOffers: [offer],
  compareResultByReq: {}, suppliers: [{ id: 3, name: 'Поставщик' }], parseOfferItems: () => [], canApprove: true };
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });
it('refreshes the displayed quote together with recipient evidence', async () => {
  global.fetch = jest.fn(async url => ({ ok: true, json: async () => url.endsWith('/recipients')
    ? [{ id: 4, actualMaxQueueStatus: 'failed' }] : [{ ...offer, pricePerUnit: 30, totalPrice: 60, supplierMessage: 'Новые условия' }] }));
  render(<OffersBlock {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Обновить КП и уведомления' }));
  await screen.findByText('💬 «Новые условия»');
  expect(screen.getByText('MAX: Ошибка отправки в MAX')).toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledTimes(2);
});
it('rejects malformed successful JSON and hides stale selection actions', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
  render(<OffersBlock {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Обновить КП и уведомления' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'Выбрать' })).not.toBeInTheDocument();
  expect(screen.queryByText('Получатели КП не зафиксированы.')).not.toBeInTheDocument();
});
it('discards an old company response after switching context', async () => {
  const finishes = [];
  global.fetch = jest.fn(() => new Promise(resolve => { finishes.push(resolve); }));
  const { rerender } = render(<OffersBlock {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Обновить КП и уведомления' }));
  rerender(<OffersBlock {...props} request={{ id: 2, companyId: 9 }} companyContext={{ selectedCompanyId: 9 }} supplierOffers={[]} />);
  await act(async () => { finishes.forEach(finish => finish({ ok: true, json: async () => [{ ...offer, supplierMessage: 'Чужие данные' }] })); });
  await waitFor(() => expect(screen.queryByText(/Чужие данные/)).not.toBeInTheDocument());
});
it('lets an assigned supply specialist choose a quote without the request approval button', () => {
  render(<OffersBlock {...props} canApprove={false} canChooseOffer user={{id: 9, role: 'снабженец'}} />);
  expect(screen.getByRole('button', {name: 'Выбрать'})).toBeInTheDocument();
});

it('hides quote choice from a foreman', () => {
  render(<OffersBlock {...props} canApprove={false} canChooseOffer={false} user={{id: 4, role: 'прораб'}} />);
  expect(screen.queryByRole('button', {name: 'Выбрать'})).not.toBeInTheDocument();
});

it('points an approved quote to the contract check for a supply specialist', async () => {
  const previous = process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED;
  process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED = 'true';
  global.fetch = jest.fn(async url => ({ok: true, json: async () => String(url).includes('/contracts') ? {items: []} : []}));
  try {
    render(<OffersBlock {...props} user={{id: 9, role: 'снабженец'}} companyContext={{selectedCompanyId: 2, selectedCompany: {role: 'снабженец'}}} supplierOffers={[{...offer, status: 'Утверждено'}]} />);
    expect(await screen.findByRole('button', {name: 'Проверить договор'})).toBeInTheDocument();
    expect(screen.getByText(/Документы поставщиков/)).toBeInTheDocument();
  } finally {
    if (previous === undefined) delete process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED;
    else process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED = previous;
  }
});

it('shows the person who actually approved the quote', async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => [
    {eventType: 'selected', actorName: 'Ирина Снабженец', actorRole: 'снабженец'},
  ]}));
  render(<OffersBlock {...props} supplierOffers={[{...offer, status: 'Утверждено'}]} />);
  expect(await screen.findByText('Утвердил: Ирина Снабженец, снабженец')).toBeInTheDocument();
  expect(screen.getByText('Заказ поставщику уже создан')).toBeInTheDocument();
  expect(screen.queryByRole('button', {name: 'Выбрать'})).not.toBeInTheDocument();
});

it('keeps comparison discoverable and explains the missing response', () => {
  render(<OffersBlock {...props} />);
  expect(screen.getByRole('button', { name: 'Сравнить предложения' })).toBeDisabled();
  expect(screen.getByText('Получено одно КП. Для сравнения нужны ответы двух поставщиков.')).toBeVisible();
  expect(screen.queryByText(/из 2/)).not.toBeInTheDocument();
});
it('compares the current request when two suppliers have replied', () => {
  const compare = jest.fn();
  render(<OffersBlock {...props} runCompareKp={compare} supplierOffers={[offer, {...offer, id: 9, supplierId: 4}]} />);
  expect(screen.queryByText(/ответы двух поставщиков/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Сравнить предложения' }));
  expect(compare).toHaveBeenCalledWith(1);
});
it('marks only the current comparison winner and ignores old AI flags', () => {
  render(<OffersBlock {...props} supplierOffers={[{...offer, aiRecommended: true}, {...offer, id: 9, supplierId: 4}]} compareResultByReq={{1: {bestOfferId: 9, bestSupplier: 'Другой', ranking: []}}} />);
  expect(screen.getAllByText('Лучшее по сравнению')).toHaveLength(1);
  expect(screen.queryByText('🤖 AI рек.')).not.toBeInTheDocument();
});
it('does not label a quote recommended when comparison fails', () => {
  render(<OffersBlock {...props} compareResultByReq={{1: {bestOfferId: 7, error: 'Сравнение недоступно'}}} />);
  expect(screen.queryByText('Лучшее по сравнению')).not.toBeInTheDocument();
});
it('opens and focuses the recommended card without selecting the supplier', () => {
  const originalScroll = HTMLElement.prototype.scrollIntoView;
  const scroll = jest.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  const select = jest.fn();
  try {
    render(<OffersBlock {...props} selectSupplierOffer={select} compareResultByReq={{1: {bestOfferId: 7, bestSupplier: 'Поставщик', ranking: []}}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Открыть предложение' }));
    expect(screen.getByRole('group', {name:'КП №7'})).toHaveFocus();
    expect(scroll).toHaveBeenCalledWith({block: 'center'});
    expect(select).not.toHaveBeenCalled();
  } finally {
    HTMLElement.prototype.scrollIntoView = originalScroll;
  }
});

it('ties dispatch evidence to the correct supplier and shows failed channel', async ()=>{
  global.fetch = jest.fn(async url=>({ok:true,json:async()=>url.endsWith('/recipients')?[
    {id:1,supplierId:3,maxQueueEvidence:'matched',actualMaxQueueStatus:'failed',maxFailedAt:'2026-12-13T23:17:24Z'},
    {id:2,supplierId:4,emailNotificationStatus:'Отправлено',emailSentAt:'2026-12-13T23:18:24Z'},
  ]:[offer,{...offer,id:8,supplierId:4}]}));
  render(<OffersBlock {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'Обновить КП и уведомления'}));
  const section=await screen.findByRole('region',{name:'Кому ушёл запрос'});
  await waitFor(()=>expect(section).toHaveTextContent('MAX — ошибка'));
  expect(section).toHaveTextContent('Почта — отправлено');
  expect(section).toHaveTextContent('14.12.2026, 02:18 МСК');
});

it('routes comparison choices to existing selection and opens the scoped order for review', () => {
  const select = jest.fn();
  const scoped = { ...offer, id: 8, supplierId: 4, requestedItemsJson: [] };
  const ranking = [
    { offerId: 7, supplier: 'Первый', totalPrice: 20, deliveryDays: 2 },
    { offerId: 8, supplier: 'Второй', totalPrice: 10, deliveryDays: 4 },
    { offerId: 9, supplier: 'Отозванный', totalPrice: 10, deliveryDays: 4 },
  ];
  render(<OffersBlock {...props} selectSupplierOffer={select} supplierOffers={[offer, scoped, {
    ...offer, id: 9, supplierId: 5, status: 'Отозвано',
  }]} compareResultByReq={{ 1: { bestOfferId: 7, bestSupplier: 'Первый', ranking } }} />);
  expect(screen.queryByRole('button', { name: 'Выбрать КП: Отозванный' })).not.toBeInTheDocument();
  const originalScroll = HTMLElement.prototype.scrollIntoView;
  const scroll = jest.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать КП: Второй' }));
    expect(scroll).toHaveBeenCalledWith({ block: 'center' });
    expect(screen.getByRole('group', { name: 'КП №8' })).toHaveFocus();
    expect(select).not.toHaveBeenCalled();
  } finally {
    HTMLElement.prototype.scrollIntoView = originalScroll;
  }
  fireEvent.click(screen.getByRole('button', { name: 'Выбрать КП: Первый' }));
  expect(select).toHaveBeenCalledWith(7);
});

it('does not count a pending, declined or withdrawn offer as a reply for comparison',()=>{
  const offers=['Ожидает ответа','Отклонено','Отозвано'].map((status,i)=>({...offer,id:i+1,supplierId:i+1,status}));
  render(<OffersBlock {...props} supplierOffers={offers}/>);
  expect(screen.getByText('Пока нет КП для сравнения. Нужны ответы двух поставщиков.')).toBeVisible();
  expect(screen.getByRole('button',{name:'Сравнить предложения'})).toBeDisabled();
});

it('keeps the comparison threshold separate from the number invited on the offers page',()=>{
  const page=(offers,isLeadership=true)=><SuppliersPage {...props} suppliersTab="offers"
    supplierOffers={offers} isLeadership={isLeadership} newRequest={{}} supplyRequests={[props.request]}
    parseSupplyItems={()=>[]} renderSupplyRequestOrigin={()=>null}/>;
  const {rerender}=render(page([offer]));
  expect(screen.getByText(/^Получено одно КП\./)).toBeVisible();
  expect(screen.queryByText(/из 2/)).not.toBeInTheDocument();
  rerender(page([offer,{...offer,supplierId:5,id:9,status:'Ожидает ответа'}]));
  expect(screen.getByText(/^Получено одно КП\./)).toBeVisible();
  rerender(page([offer],false));
  expect(screen.queryByText(/^Получено одно КП\./)).not.toBeInTheDocument();
});

it.each(['прораб','кладовщик','стройконтроль','технадзор'])(
  'для роли %s получение КП определяется статусом, даже когда стоимость скрыта',
  role => {
    const view = status => <OffersBlock {...props} user={{id:4,role}} canApprove={false} canChooseOffer={false}
      supplierOffers={[{...offer,status,paymentTerms:'Предоплата',supplierMessage:'Условия поставщика'}]}/>;
    const {rerender} = render(view('Ожидает ответа'));
    expect(screen.getByText(/Поставщик ещё не ответил/)).toBeVisible();
    rerender(view('Получено'));
    const card = screen.getByRole('group',{name:'КП №7'});
    expect(card).toHaveTextContent('Получено');
    expect(card).not.toHaveTextContent(/Поставщик ещё не ответил|₽|итого|Предоплата|Условия поставщика/);
    expect(screen.queryByRole('button',{name:'Выбрать'})).not.toBeInTheDocument();
  }
);

it('показывает ожидание только у поставщика без ответа в заявке и в списке КП', () => {
  const supplierOffers = ['Ожидает ответа','Получено','Отклонено','Отозвано'].map((status,i) =>
    ({id:20+i,requestId:1,supplierId:10+i,status}));
  const {unmount} = render(<OffersBlock {...props} supplierOffers={supplierOffers}/>);
  expect(screen.getAllByText(/Поставщик ещё не ответил/)).toHaveLength(1);
  expect(screen.getByRole('group',{name:'КП №20'})).toHaveTextContent('Поставщик ещё не ответил');
  unmount();
  render(<SuppliersPage {...props} suppliersTab="offers" supplierOffers={supplierOffers}
    newRequest={{}} supplyRequests={[props.request]} parseSupplyItems={()=>[]} renderSupplyRequestOrigin={()=>null}/>);
  expect(screen.getAllByText(/Поставщик ещё не ответил/)).toHaveLength(1);
});
