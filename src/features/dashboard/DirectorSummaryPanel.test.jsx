import React from 'react';
import {fireEvent, render, screen, within} from '@testing-library/react';
import DirectorSummaryPanel from './DirectorSummaryPanel';

const summary = {
  status: 'ready',
  data: {
    available: true,
    historyCount: 1,
    metrics: [
      {key: 'cash', group: 'balances', label: 'Касса', amount: '60.00', count: 3, unit: 'RUB'},
      {key: 'payables', group: 'obligations', label: 'Кредиторка', amount: '150.00', count: 1, unit: 'RUB'},
      {key: 'budgetDeviation', group: 'deviations', label: 'Отклонение бюджета', amount: '-890.00', count: 1, unit: 'RUB'},
    ],
  },
};

test('director summary metrics open primary records and navigate to the source', () => {
  const onOpenMetric = jest.fn();
  const onOpenRecord = jest.fn();
  const record = {
    id: 31,
    type: 'supplier_invoice',
    documentType: 'Счёт поставщика',
    amount: '150.00',
    status: 'Частично оплачен',
    date: '2026-12-01',
    title: 'Счёт С-1 · Поставщик',
    href: {page: 'accounting', tab: 'incoming', documentId: 31},
  };
  const {rerender} = render(
    <DirectorSummaryPanel summaryState={summary} recordsState={{metric: '', status: 'idle'}} onOpenMetric={onOpenMetric} onOpenRecord={onOpenRecord}/>
  );
  fireEvent.click(screen.getByRole('button', {name: /Кредиторка/}));
  expect(onOpenMetric).toHaveBeenCalledWith('payables');
  rerender(
    <DirectorSummaryPanel
      summaryState={summary}
      recordsState={{metric: 'payables', status: 'ready', data: {matched: true, recordSum: '150.00', unit: 'RUB', records: [record]}}}
      onOpenMetric={onOpenMetric}
      onOpenRecord={onOpenRecord}
    />
  );
  expect(screen.getByRole('button', {name: /Счёт С-1/})).toHaveTextContent('01.12.2026');
  fireEvent.click(screen.getByRole('button', {name: /Счёт С-1/}));
  expect(record.date).toBe('2026-12-01');
  expect(onOpenRecord).toHaveBeenCalledWith(record);
  expect(screen.getByText(/сходится с итогом/)).toBeInTheDocument();
});

test('director summary shows empty, company and error states', () => {
  const {rerender} = render(<DirectorSummaryPanel summaryState={{status: 'select-company'}}/>);
  expect(screen.getByText(/Выберите одну компанию/)).toBeInTheDocument();
  rerender(<DirectorSummaryPanel summaryState={{status: 'error', error: 'Недостаточно прав'}}/>);
  expect(screen.getByRole('alert')).toHaveTextContent('Недостаточно прав');
  rerender(
    <DirectorSummaryPanel
      summaryState={summary}
      recordsState={{metric: 'cash', status: 'empty', data: {records: []}}}
    />
  );
  expect(screen.getByText(/первичных записей нет/)).toBeInTheDocument();
});

test('director sees six sections without deriving new totals or losing primary-record links', () => {
  const entries = [
    ['cash','Касса','60.00','balances'],
    ['bank','Банковские счета','90.00','balances'],
    ['moneyTotal','Общий остаток','150.00','balances'],
    ['internalTransfers','Внутренние переводы','0.00','balances'],
    ['receivables','Дебиторка','120.00','obligations'],
    ['payables','Кредиторка','150.00','obligations'],
    ['overdueInvoices','Просроченные счета','30.00','obligations'],
    ['overdueActs','Просроченные акты','20.00','obligations'],
    ['overduePayouts','Просроченные выплаты','10.00','obligations'],
    ['budgetDeviation','Отклонение бюджета','-890.00','deviations'],
    ['estimateDeviation','Отклонение сметы','50.00','deviations'],
    ['deadlineOverdue','Просроченные сроки','2','deviations','count'],
    ['overspend','Перерасход','30.00','deviations'],
  ].map(([key,label,amount,group,unit='RUB']) => ({key,label,amount,group,unit,count:1}));
  const state = {status:'ready',data:{...summary.data,metrics:entries,generatedOn:'2026-12-26',includeArchived:false}};
  const onOpenMetric = jest.fn();
  render(<DirectorSummaryPanel isMobile projectStats={<button>Активные объекты: 2</button>}
    summaryState={state} onOpenMetric={onOpenMetric}/>);
  const panel=screen.getByRole('region',{name:'Сводка директора'});
  expect(within(panel).getAllByRole('heading',{level:3}).map(node=>node.textContent))
    .toEqual(['Деньги','Нам должны','Мы должны','Объекты','Результат','Внимание']);
  expect(within(panel).getByText('Данные на 26.12.2026 · Архивные объекты: исключены')).toBeVisible();
  const money=within(panel).getByRole('region',{name:'Деньги'});
  expect(within(money).getAllByRole('button')[0]).toHaveTextContent('Общий остаток');
  expect(within(money).getByRole('button',{name:/Общий остаток/})).toHaveTextContent('150,00 ₽');
  expect(within(panel).getByRole('region',{name:'Объекты'})).toHaveTextContent('Активные объекты: 2');
  expect(within(panel).getByRole('region',{name:'Нам должны'})).toHaveTextContent('Дебиторка');
  expect(within(panel).getByRole('region',{name:'Мы должны'})).toHaveTextContent('Кредиторка');
  expect(within(panel).getByRole('region',{name:'Результат'})).toHaveTextContent('не прибыль');
  expect(within(panel).getByRole('region',{name:'Внимание'})).toHaveTextContent('Просроченные сроки');
  for(const metric of entries){
    const button=within(panel).getByRole('button',{name:new RegExp('^'+metric.label+' ')});
    fireEvent.click(button);
    expect(onOpenMetric).toHaveBeenLastCalledWith(metric.key);
  }
  expect(onOpenMetric).toHaveBeenCalledTimes(entries.length);
});

test('unavailable metrics remain unknown, and every six-section heading stays visible',()=>{
  render(<DirectorSummaryPanel projectStats={<span>Существующая сводка объектов</span>} summaryState={{
    status:'ready',data:{...summary.data,metrics:[{key:'moneyTotal',label:'Общий остаток',amount:null,unit:'RUB'}]},
  }}/>);
  expect(screen.getByRole('button',{name:/Общий остаток/})).toHaveTextContent('—');
  expect(screen.getByRole('region',{name:'Нам должны'})).toHaveTextContent('Нет данных');
  expect(screen.getByRole('region',{name:'Мы должны'})).toHaveTextContent('Нет данных');
  expect(screen.getByRole('region',{name:'Результат'})).toHaveTextContent('Нет данных');
});

test('при переходе между показателями детализация обозначает текущий раздел и сохраняет закрытие', () => {
  const close = jest.fn();
  const view = metric => <DirectorSummaryPanel isMobile summaryState={summary}
    recordsState={{metric, status:'empty'}} onCloseMetric={close} />;
  const {rerender} = render(view('cash'));
  expect(screen.getByRole('region', {name:'Первичные записи · Касса'})).toHaveTextContent('Касса');
  rerender(view('payables'));
  expect(screen.queryByRole('region', {name:'Первичные записи · Касса'})).toBeNull();
  const records = screen.getByRole('region', {name:'Первичные записи · Кредиторка'});
  expect(records).toHaveTextContent('Кредиторка');
  expect(screen.getByRole('button', {name:/Кредиторка/, pressed:true})).toBeVisible();
  fireEvent.click(within(records).getByRole('button', {name:'Закрыть'}));
  expect(close).toHaveBeenCalledTimes(1);
  rerender(view(''));
  expect(screen.queryByRole('region', {name:/Первичные записи/})).toBeNull();
});

test('сводка сохраняет календарную дату без сдвига и не подставляет дату отсутствующего документа', () => {
  const records = [
    {type: 'invoice', id: 1, title: 'Без документа', date: null},
    {type: 'invoice', id: 2, title: 'Счёт за апрель', date: '30.04.2026'},
  ];
  render(<DirectorSummaryPanel
    summaryState={{...summary, data: {...summary.data, generatedOn: '2027-01-01T00:01:00+03:00'}}}
    recordsState={{metric: 'cash', status: 'ready', data: {records, recordSum: '0.00'}}}
  />);
  expect(screen.getByText('Данные на 01.01.2027')).toBeVisible();
  expect(screen.getByRole('button', {name: /Без документа/})).toHaveTextContent('без даты');
  expect(screen.getByRole('button', {name: /Счёт за апрель/})).toHaveTextContent('30.04.2026');
});
