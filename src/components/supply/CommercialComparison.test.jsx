import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import CommercialComparison from './CommercialComparison';

test('shows full total, excluded quotes and honest model fallback', () => {
  render(<CommercialComparison C={{}} compareResult={{ bestSupplier: 'Вист', ranking: [{ offerId: 1, supplier: 'Вист', totalPrice: 1010, pricePerUnit: 10, deliveryDays: 2, score: 80, vatIncluded: true }], excludedOffers: [{ offerId: 2, supplier: 'Другой', reason: 'Срок действия КП истёк' }] }} />);
  expect(screen.getByText('Сумма КП')).toBeInTheDocument();
  expect(screen.getByText(/^1 010,00 ₽$/)).toBeInTheDocument();
  expect(screen.getByText(/Пояснение ИИ сейчас недоступно/)).toBeInTheDocument();
  expect(screen.getByText(/Другой: Срок действия/)).toBeInTheDocument();
});

test('no eligible quotes still explains exclusions without announcing a winner', () => {
  render(<CommercialComparison C={{}} compareResult={{ error: 'Нет подходящих КП', excludedOffers: [{ offerId: 2, supplier: 'Другой', reason: 'Проверьте состав' }] }} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Нет подходящих КП');
  expect(screen.getByText(/Другой: Проверьте состав/)).toBeInTheDocument();
  expect(screen.queryByText(/ЛУЧШЕЕ ПРЕДЛОЖЕНИЕ/)).not.toBeInTheDocument();
});

 test('explains the next step without approving the recommended offer', () => {
  render(<CommercialComparison C={{}} compareResult={{bestOfferId: 2, bestSupplier: 'Вист', aiText: 'Полная заявка дешевле', ranking: [{offerId: 2, supplier: 'Вист', totalPrice: 1200, deliveryDays: 1}]}} />);
  expect(screen.getByText(/Почему этот вариант/)).toHaveTextContent('Полная заявка дешевле');
  expect(screen.getByText(/Подтвердите заказ в карточке поставщика/)).toBeInTheDocument();
  expect(screen.getByText('Это рекомендация. Поставщик пока не выбран.')).toBeInTheDocument();
  expect(screen.queryByRole('button', {name: 'Выбрать'})).not.toBeInTheDocument();
});

test('does not claim an approved supplier is unselected', () => {
 render(<CommercialComparison C={{}} hasSelectedOffer compareResult={{bestSupplier: 'Вист', ranking: []}} />);
 expect(screen.getByText('Поставщик уже выбран. Сравнение не меняет ваш выбор.')).toBeInTheDocument();
 expect(screen.queryByText('Это рекомендация. Поставщик пока не выбран.')).not.toBeInTheDocument();
});

test('opens the recommended offer without choosing or approving it', () => {
 const open = jest.fn();
 render(<CommercialComparison C={{}} onShowOffer={open} compareResult={{bestOfferId: 9, bestSupplier: 'Вист', ranking: []}} />);
 fireEvent.click(screen.getByRole('button', {name: 'Открыть предложение'}));
 expect(open).toHaveBeenCalledWith(9);
 expect(screen.getByText('Это рекомендация. Поставщик пока не выбран.')).toBeInTheDocument();
});

test('compares in supplier columns, marks distinct price and delivery winners, and invokes an explicit choice', () => {
  const choose = jest.fn();
  const ranking = [
    { offerId: 1, supplier: 'Первый', totalPrice: 4000, deliveryDays: 2, vatIncluded: false },
    { offerId: 2, supplier: 'Второй', totalPrice: 5000, deliveryDays: 0, vatIncluded: true },
  ];
  render(<CommercialComparison C={{}} compareResult={{ bestOfferId: 1, bestSupplier: 'Первый', ranking }}
    selectableOfferIds={[2]} onChooseOffer={choose} />);
  expect(screen.getByRole('columnheader', {name:'Первый'})).toBeInTheDocument();
  expect(screen.getByRole('columnheader', {name:'Второй'})).toBeInTheDocument();
  expect(screen.getByRole('cell', {name: /4 000,00.*Лучшая цена/})).toBeInTheDocument();
  expect(screen.getByRole('cell', {name: /0 дн\..*Самый короткий срок/})).toBeInTheDocument();
  expect(screen.queryByRole('button', {name:'Выбрать КП: Первый'})).not.toBeInTheDocument();
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name:'Выбрать КП: Второй'}));
  expect(choose).toHaveBeenCalledWith(2);
});
