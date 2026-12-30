import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import SupplierPaymentDialog from './SupplierPaymentDialog';
import useSupplierPaymentDialog from './useSupplierPaymentDialog';

jest.mock('./useSupplierPaymentDialog');
const props = { API: '/api', userId: 4, companyId: 2, documentKind: 'warehouse', documentId: 7, onClose: jest.fn() };
let state;
const originalFlag = process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
beforeEach(() => {
  jest.clearAllMocks(); process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED = 'true';
  state = { loading: false, busy: false, error: '', storageError: '', pending: null, success: null,
    snapshot: { canonicalTarget: { documentKind: 'invoice', documentId: 9 }, remainingAmount: '200.00',
      scope: { projectName: 'Объект', workPackage: 'Основная', supplierId: 3 } },
    history: { items: [], hasMore: false }, draft: { amount: '', paidAt: '', reason: '' },
    submit: jest.fn(), retry: jest.fn(), reload: jest.fn(), updateDraft: jest.fn(), startNext: jest.fn() };
  useSupplierPaymentDialog.mockImplementation(() => state);
});
afterAll(() => { if (originalFlag === undefined) delete process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
  else process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED = originalFlag; });

test('shows a no-object remainder and keeps the recorded-payment action available', () => {
  state.snapshot = {...state.snapshot, remainingAmount: '1000.00',
    scope: { projectName: '', workPackage: '', supplierId: 3 }};
  render(<SupplierPaymentDialog {...props} documentKind="invoice" documentId={7} />);
  expect(screen.getByText(/Без объекта/)).toBeInTheDocument();
  expect(screen.getByText('Остаток долга:')).toHaveTextContent('1 000,00 ₽');
  expect(screen.getByRole('button', {name: 'Зафиксировать выполненную оплату'})).toBeDisabled();
});

test('default-off does not render or start the hook', () => {
  delete process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
  const { container } = render(<SupplierPaymentDialog {...props} />);
  expect(container).toBeEmptyDOMElement(); expect(useSupplierPaymentDialog).not.toHaveBeenCalled();
});

test('credit form separates invoice reduction from cash refund and shows overpayment', () => {
  state.snapshot={...state.snapshot,settlementsEnabled:true,amount:'100.00',creditAmount:'80.00',effectiveAmount:'20.00',overpaidAmount:'20.00'};
  state.draft={kind:'credit',amount:'',paidAt:'',reason:''};
  render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByLabelText('Вид операции')).toHaveValue('credit');
  expect(screen.getByText(/Переплата поставщику/)).toBeInTheDocument();
  expect(screen.getByText(/Это не возврат денег/)).toBeInTheDocument();
  expect(screen.getByLabelText('Основание и номер документа')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Записать корректировку'})).toBeInTheDocument();
});
test.each([
  ['credit', /Денежного движения не будет/],
  ['refund', /Банковский перевод не выполняется/],
])('reversal of %s explains what will change', (kind, explanation) => {
  state.reversal={operation:{kind,operationId:35,amount:'20.00',paidAt:'2026-09-28',documentKind:'invoice',documentId:9},paidAt:'2026-09-28',reason:'',confirmed:false};
  state.updateReversal=jest.fn();
  render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByRole('form',{name:'Сторно операции'})).toBeInTheDocument();
  expect(screen.getByText(explanation)).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Подтверждаю сторно выбранной операции'));
  expect(state.updateReversal).toHaveBeenCalledWith({confirmed:true});
});
test('payment is recorded only after explicit confirmation that bank transfer already happened', () => {
  render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByText(/счёт #9/)).toBeInTheDocument();
  expect(screen.getByText(/накладная № 7/)).toBeInTheDocument();
  expect(screen.getByText('Программа не переводит деньги и не принимает товар на склад. Запишите оплату только после списания денег в банке.')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Сумма, ₽'), { target: { value: '10,01' } });
  expect(state.updateDraft).toHaveBeenCalledWith({ amount: '10,01' });
  expect(screen.getByLabelText('Дата оплаты')).toHaveAttribute('type', 'date');
  expect(screen.getByLabelText('Номер платёжного поручения или основание')).toBeInTheDocument();
  const submit = screen.getByRole('button', { name: 'Зафиксировать выполненную оплату' });
  expect(submit).toBeDisabled();
  fireEvent.submit(screen.getByRole('form', { name: 'Запись платежа' }));
  expect(state.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Подтверждаю: деньги уже перечислены поставщику через банк' }));
  expect(submit).toBeEnabled();
  fireEvent.submit(screen.getByRole('form', { name: 'Запись платежа' }));
  expect(state.submit).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' }); expect(props.onClose).toHaveBeenCalledTimes(1);
});
test('shows frozen destination requisites before recording a bank payment', () => {
  state.snapshot = {...state.snapshot, paymentRequisites:{
    contractNumber:'Д-1',contractDate:'2026-09-22',
    supplier:{fullName:'ООО Поставщик',inn:'2632090186',kpp:'263201001',bankName:'Тест Банк',bik:'044525411',rs:'40702810415590000143',ks:'30101810145250000411'},
  }};
  render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByRole('group',{name:'Куда перечислять'})).toHaveTextContent('ООО Поставщик');
  expect(screen.getByRole('group',{name:'Куда перечислять'})).toHaveTextContent('ИНН 2632090186 · КПП 263201001');
  expect(screen.getByRole('group',{name:'Куда перечислять'})).toHaveTextContent('Тест Банк · БИК 044525411');
  expect(screen.getByRole('group',{name:'Куда перечислять'})).toHaveTextContent('40702810415590000143');
  expect(screen.getByRole('group',{name:'Куда перечислять'})).toHaveTextContent('Договор № Д-1 от 2026-09-22');
});
test('failed read still displays exact saved command and retry, without discard', () => {
  state.snapshot = null; state.history = null; state.error = 'not_found';
  state.pending = { userId: 4, companyId: 2, version: 1, body: { requestId: 'stored-uuid', kind: 'payment',
    documentKind: 'invoice', documentId: 15, amount: '17.01', paidAt: '2026-09-18', reason: 'Точный текст' } };
  render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByText('not_found')).toBeInTheDocument();
  const command = screen.getByLabelText('Сохранённая команда');
  expect(JSON.parse(command.textContent)).toEqual(state.pending);
  fireEvent.click(screen.getByRole('button', { name: 'Повторить сохранённый запрос' }));
  expect(state.retry).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: /удалить/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Зафиксировать выполненную оплату' })).not.toBeInTheDocument();
});
test('busy disables inputs; success requires explicit new intent', () => {
  state.busy = true;
  const { rerender } = render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByLabelText('Сумма, ₽')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Запись…' })).toBeDisabled();
  state = { ...state, busy: false, success: { operationId: 31 } }; rerender(<SupplierPaymentDialog {...props} />);
  expect(screen.queryByRole('button', { name: 'Зафиксировать выполненную оплату' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Новая операция' })); expect(state.startNext).toHaveBeenCalledTimes(1);
});
test('history distinguishes reversal and does not claim first page complete', () => {
  state.history = { hasMore: true, items: [{ operationId: 31, kind: 'reversal', amount: '10.00',
    paidAt: '2026-09-18', reason: 'Ошибка суммы', reversesId: 30 }] };
  render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByText(/Сторно операции #30/)).toBeInTheDocument();
  expect(screen.getByText('Ошибка суммы')).toBeInTheDocument();
  expect(screen.getByText(/Показаны последние/)).toBeInTheDocument();
});
test('focus is trapped and restored on close', () => {
  const opener = document.createElement('button'); document.body.appendChild(opener); opener.focus();
  const { unmount } = render(<SupplierPaymentDialog {...props} />);
  const close = screen.getByRole('button', { name: 'Закрыть' }); expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(screen.getByText('История платежей · 0')).toHaveFocus();
  unmount(); expect(opener).toHaveFocus(); opener.remove();
});

test('eligible history offers reversal; form shows original amount/date and explicit confirmation', () => {
  const operation = { operationId: 51, companyId: 2, documentKind: 'warehouse', documentId: 7,
    kind: 'payment', amount: '10.01', paidAt: '2026-09-17', reversedById: null };
  state.history.items = [operation, { ...operation, operationId: 52, reversedById: 53 }];
  state.beginReversal = jest.fn(); state.updateReversal = jest.fn(); state.submitReversal = jest.fn(); state.cancelReversal = jest.fn();
  const { rerender } = render(<SupplierPaymentDialog {...props} />);
  fireEvent.click(screen.getByText('История платежей · 2'));
  expect(screen.getAllByRole('button', { name: /Сторнировать платёж/ })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Сторнировать платёж #51' }));
  expect(state.beginReversal).toHaveBeenCalledWith(51);
  state = { ...state, reversal: { operation, paidAt: '', reason: '', confirmed: false } }; rerender(<SupplierPaymentDialog {...props} />);
  expect(screen.getByText(/Исходный платёж #51.*10,01.*2026-09-17/)).toBeInTheDocument();
  expect(screen.queryByLabelText('Сумма, ₽')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Дата сторно')).toHaveAttribute('type', 'date');
  expect(screen.getByLabelText('Причина сторно')).toBeRequired();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Подтверждаю сторно выбранного платежа' }));
  expect(state.updateReversal).toHaveBeenCalledWith({ confirmed: true });
  fireEvent.submit(screen.getByRole('form', { name: 'Сторно платежа' })); expect(state.submitReversal).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Отменить черновик сторно' })); expect(state.cancelReversal).toHaveBeenCalledTimes(1);
});

test('reversal success is not labelled as a new payment', () => {
  state.success = { kind: 'reversal', operationId: 61 };
  render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByText('Сторно подтверждено. Операция #61.')).toBeInTheDocument();
  expect(screen.queryByText(/Платёж подтверждён/)).not.toBeInTheDocument();
});

test('cancellation warns explicitly; marked request exposes only cancellation retry', () => {
  state.pending = { body: { kind: 'payment', requestId: 'saved' } };
  state.confirmCancellation = jest.fn(); state.cancelPending = jest.fn();
  const { rerender } = render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByText('Повторная проверка не создаст второй платёж и не отменит записанную операцию.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Отменить попытку' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Подтверждаю отмену сохранённой попытки' }));
  expect(state.confirmCancellation).toHaveBeenCalledWith(true);
  state = { ...state, pending: { ...state.pending, cancelRequested: true } }; rerender(<SupplierPaymentDialog {...props} />);
  expect(screen.queryByRole('button', { name: 'Повторить сохранённый запрос' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить отмену попытки' })); expect(state.cancelPending).toHaveBeenCalledTimes(1);
});

test('cancelled attempt is distinct from confirmed money operation', () => {
  state.success = { status: 'cancelled', cancelledAt: '2026-09-18T12:00:00Z' };
  render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByText('Попытка отменена. Денежная операция не проведена.')).toBeInTheDocument();
  expect(screen.queryByText(/Платёж подтверждён|Сторно подтверждено/)).not.toBeInTheDocument();
});


test('ordinary payment keeps legacy corrections collapsed', () => {
  render(<SupplierPaymentDialog {...props} documentKind="invoice" documentId={9} />);
  expect(screen.getByRole('group', {name: 'Сверка документов и исправления'})).not.toHaveAttribute('open');
  expect(screen.getByRole('group', {name: 'Сверка документов и исправления'})).not.toHaveTextContent('}');
  expect(screen.getByRole('form', { name: 'Запись платежа' })).toBeInTheDocument();
});

test('opening review remains reachable when an unregistered mixed document cannot load', () => {
  const previous = process.env.REACT_APP_SUPPLIER_OPENING_CONFIRMATIONS_ENABLED;
  process.env.REACT_APP_SUPPLIER_OPENING_CONFIRMATIONS_ENABLED = 'true';
  try {
    state.snapshot = null; state.history = null; state.error = 'Пакет накладной требует сверки';
    const { rerender } = render(<SupplierPaymentDialog {...props} documentKind="invoice" documentId={9} />);
    expect(screen.getByRole('group', {name: 'Сверка документов и исправления'})).toHaveAttribute('open');
    expect(screen.getByRole('button', { name: 'Сверить прежнюю оплату' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Зафиксировать выполненную оплату' })).toBeDisabled();
    state = { ...state, busy: true };
    rerender(<SupplierPaymentDialog {...props} documentKind="invoice" documentId={9} />);
    expect(screen.getByRole('button', { name: 'Сверить прежнюю оплату' })).toBeDisabled();
  } finally {
    if (previous === undefined) delete process.env.REACT_APP_SUPPLIER_OPENING_CONFIRMATIONS_ENABLED;
    else process.env.REACT_APP_SUPPLIER_OPENING_CONFIRMATIONS_ENABLED = previous;
  }
});


test('fills the remaining debt without recording a payment or confirming a transfer', () => {
  render(<SupplierPaymentDialog {...props} />);
  fireEvent.click(screen.getByRole('button', {name: 'Весь остаток: 200,00 ₽'}));
  expect(state.updateDraft).toHaveBeenCalledWith({amount: '200.00'});
  expect(state.submit).not.toHaveBeenCalled();
  expect(screen.getByRole('checkbox', {name: 'Подтверждаю: деньги уже перечислены поставщику через банк'})).not.toBeChecked();
});

test('remaining debt shortcut is disabled while busy and absent for a refund', () => {
  state.busy = true;
  const {rerender} = render(<SupplierPaymentDialog {...props} />);
  expect(screen.getByRole('button', {name: /Весь остаток/})).toBeDisabled();
  state = {...state, busy: false, draft: {...state.draft, kind: 'refund'}};
  rerender(<SupplierPaymentDialog {...props} />);
  expect(screen.queryByRole('button', {name: /Весь остаток/})).not.toBeInTheDocument();
});


test('document error offers navigation to reconciliation without sending money', () => {
  state.snapshot = null; state.history = null; state.error = 'Пакет накладной требует сверки';
  const originalScroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = jest.fn();
  try {
    render(<SupplierPaymentDialog {...props} documentKind="invoice" documentId={9} />);
    fireEvent.click(screen.getByRole('button', {name: 'Перейти к сверке'}));
    expect(screen.getByText('Сверка документов и исправления')).toHaveFocus();
    expect(state.submit).not.toHaveBeenCalled();
  } finally {
    Element.prototype.scrollIntoView = originalScroll;
  }
});
