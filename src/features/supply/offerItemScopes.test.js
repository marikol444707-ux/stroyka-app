import {requestForOffer, singleLineQuotePrices} from './offerItemScopes';

const plaster = {materialName:'Штукатурка', quantity:10, unit:'мешок', workPackage:'Отделка', requestPosition:1};
const request = {materialName:'2 позиции', quantity:2, unit:'поз.', workPackage:'Основная'};

it('sends the assigned line and its price even when the form only shows a single input', () => {
  const offer = {requestedItemsJson: JSON.stringify([plaster])};
  const scoped = requestForOffer(request, offer);
  expect(scoped.quantity).toBe(10);
  expect(singleLineQuotePrices(scoped, offer, scoped.items[0], '400')).toEqual({
    pricePerUnit:400,
    itemsKp:[{materialName:'Штукатурка', quantity:10, unit:'мешок', workPackage:'Отделка', pricePerUnit:400}],
  });
});

it('preserves the existing single-price contract for old offers with no assigned rows', () => {
  expect(singleLineQuotePrices({...request, quantity:10}, {}, undefined, '400')).toEqual({
    pricePerUnit:400, quantity:10, totalPrice:4000,
  });
});
