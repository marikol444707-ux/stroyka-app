import React from 'react';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import DirectorSummaryPanel from './DirectorSummaryPanel';
import {useDirectorSummary} from './useDirectorSummary';

const historical = [
  {id:31, type:'supplier_invoice', documentType:'Счёт поставщика', title:'Действующий счёт', amount:'150.00'},
  {id:32, type:'supplier_invoice', documentType:'Счёт поставщика', title:'Счёт архивного объекта', amount:'150.03'},
];
const response = payload => ({ok:true, json:async()=>payload});
const context = {mode:'company', selectedCompanyId:2};

function Harness({companyContext=context, enabled=true}) {
  const summary = useDirectorSummary({API:'/api', enabled, companyContext});
  return <DirectorSummaryPanel summaryState={summary.state} recordsState={summary.recordsState}
    onOpenMetric={summary.openMetric} onCloseMetric={summary.closeMetric}
    includeArchived={summary.includeArchived} onChangeArchive={summary.setIncludeArchived}
    projectStats={<span>Действующий объект</span>}/>;
}

const payloadFor = (url, options) => {
  const parsed = new URL(url, 'https://synthetic.invalid');
  const includeArchived = parsed.searchParams.get('includeArchived') === 'true';
  const companyId = Number(options.headers['X-Company-Id']);
  const records = includeArchived ? historical : historical.slice(0,1);
  const amount = includeArchived ? '300.03' : '150.00';
  return parsed.pathname.endsWith('/records')
    ? {metric:parsed.searchParams.get('metric'), companyId,includeArchived, records, recordSum:amount, matched:true, unit:'RUB'}
    : {available:true,companyId,includeArchived,generatedOn:'2026-12-26',metrics:[
      {key:'payables',label:'Кредиторка',group:'obligations',amount,unit:'RUB',count:records.length},
      {key:'moneyTotal',label:'Общий остаток',group:'balances',amount:'60.00',unit:'RUB',count:1},
    ]};
};
const originalFetch = global.fetch;
beforeEach(() => {
  global.fetch = jest.fn(async (url, options) => response(payloadFor(url,options)));
});
afterEach(() => { global.fetch = originalFetch; });

async function openPayables(amount) {
  const button=await screen.findByRole('button',{name:new RegExp('Кредиторка.*'+amount)});
  fireEvent.click(button);
  await screen.findByText(/сходится с итогом/);
}

test('a summary request that never answers stops loading and shows the timeout', async () => {
  jest.useFakeTimers();
  global.fetch = jest.fn((_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    });
  }));
  render(<Harness/>);
  expect(screen.getByText(/Загружаю остатки/)).toBeVisible();
  await act(async () => { jest.advanceTimersByTime(20000); });
  expect(await screen.findByRole('alert')).toHaveTextContent('Сводка не ответила');
  jest.useRealTimers();
});

test('historical total defaults to all objects and includes the archive contribution exactly once', async () => {
  render(<Harness/>);
  expect(screen.getByLabelText('Объекты в финансовой сводке')).toHaveValue('all');
  await openPayables('300,03');
  expect(screen.getByText('Счёт архивного объекта')).toBeVisible();
  expect(screen.getAllByText('Счёт архивного объекта')).toHaveLength(1);
  expect(screen.getByText(/Сумма записей 300,03 ₽/)).toBeVisible();
  expect(screen.getByRole('button',{name:/Общий остаток/})).toHaveTextContent('60,00 ₽');
  expect(global.fetch).toHaveBeenCalledWith('/api/director-summary?includeArchived=true',expect.anything());
  expect(global.fetch).toHaveBeenCalledWith('/api/director-summary/records?metric=payables&includeArchived=true',expect.anything());

  fireEvent.change(screen.getByLabelText('Объекты в финансовой сводке'),{target:{value:'active'}});
  expect(screen.queryByText('Счёт архивного объекта')).not.toBeInTheDocument();
  await openPayables('150,00');
  expect(screen.getByText(/Сумма записей 150,00 ₽/)).toBeVisible();
  expect(screen.queryByText('Счёт архивного объекта')).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:/Общий остаток/})).toHaveTextContent('60,00 ₽');
  expect(global.fetch).toHaveBeenCalledWith('/api/director-summary?includeArchived=false',expect.anything());
  expect(global.fetch).toHaveBeenCalledWith('/api/director-summary/records?metric=payables&includeArchived=false',expect.anything());
  expect(within(screen.getByRole('region',{name:'Объекты'})).getByText(/только активные объекты/)).toBeVisible();

  fireEvent.change(screen.getByLabelText('Объекты в финансовой сводке'),{target:{value:'all'}});
  await openPayables('300,03');
  expect(screen.getAllByText('Счёт архивного объекта')).toHaveLength(1);
});

test('switching archive mode discards in-flight details and rejects a response for the old archive filter', async () => {
  let resolveOld;
  let oldSignal;
  global.fetch.mockImplementation((url, options)=>{
    if(url.includes('/records?') && url.endsWith('true')){
      oldSignal=options.signal;
      return new Promise(resolve=>{resolveOld=()=>resolve(response(payloadFor(url,options)));});
    }
    return Promise.resolve(response(payloadFor(url,options)));
  });
  render(<Harness/>);
  fireEvent.click(await screen.findByRole('button',{name:/Кредиторка.*300,03/}));
  expect(screen.getByText('Загружаю первичные записи...')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Объекты в финансовой сводке'),{target:{value:'active'}});
  expect(oldSignal.aborted).toBe(true);
  await openPayables('150,00');
  await act(async()=>resolveOld());
  expect(screen.queryByText('Счёт архивного объекта')).not.toBeInTheDocument();
  expect(screen.getByText(/Сумма записей 150,00 ₽/)).toBeVisible();
});

test('changing company mode removes previous totals and records until a company is chosen', async()=>{
  const {rerender}=render(<Harness/>);
  await openPayables('300,03');
  const count=global.fetch.mock.calls.length;
  rerender(<Harness companyContext={{mode:'all_companies'}}/>);
  expect(screen.getByText(/Выберите одну компанию/)).toBeVisible();
  expect(screen.queryByText('Счёт архивного объекта')).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/Кредиторка/})).not.toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledTimes(count);
  rerender(<Harness companyContext={{mode:'company',selectedCompanyId:5}}/>);
  await waitFor(()=>expect(global.fetch).toHaveBeenLastCalledWith('/api/director-summary?includeArchived=true',
    expect.objectContaining({headers:{'X-Company-Id':'5','X-Company-Mode':'company'}})));
  expect(await screen.findByRole('button',{name:/Кредиторка/})).toBeVisible();
});

test('does not display details returned with a different archive filter',async()=>{
  global.fetch.mockImplementation(async (url,options)=>{
    const payload=payloadFor(url,options);
    return response(url.includes('/records?') ? {...payload,includeArchived:false} : payload);
  });
  render(<Harness/>);
  fireEvent.click(await screen.findByRole('button',{name:/Кредиторка/}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Некорректный ответ сервера');
  expect(screen.queryByText('Счёт архивного объекта')).not.toBeInTheDocument();
});
