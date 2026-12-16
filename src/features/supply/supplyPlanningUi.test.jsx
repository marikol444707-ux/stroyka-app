import { fireEvent, render, screen } from '@testing-library/react';
import { createSupplyPlanningUi } from './supplyPlanningUi';
import { supplyUnitKey } from '../../utils/supplyUtils';
import { fmtMeasure, toNum } from '../../utils/measureUtils';

const item = { materialName: 'ГКЛ', quantity: '', unit: 'м²', workPackage: 'Стены' };
const row = { name: 'ГКЛ', unit: 'м²', workPackage: 'Стены', planQty: 12, supplied: 4, requested: 4, inTransit: 2, toBuy: 2 };

function openHint(rows, items = [item]) {
  const setNewSupplyReq = jest.fn();
  const {renderSupplyPlanningHint} = createSupplyPlanningUi({
    C: {}, projects: [{companyId: 1, id: 2, name: 'Школа'}],
    newSupplyReq: {project: 'Школа', items}, setNewSupplyReq, toNum, fmtMeasure, supplyUnitKey,
    materialReconciliationRows: () => rows,
    canonicalMaterialMeta: (_, name) => ({name}),
  });
  render(renderSupplyPlanningHint(items[0], 0));
  return setNewSupplyReq;
}

test('the button uses the exact line, package and unit after the other draft entries', () => {
  const update = openHint([{...row, name: 'ГКЛВ', toBuy: 55}, row], [
    item, {...item, quantity: '0.0001'}, {...item, materialName: 'ГКЛВ', quantity: 3},
    {...item, workPackage: 'Потолки', quantity: 3}, {...item, unit: 'шт', quantity: 3},
  ]);
  fireEvent.click(screen.getByRole('button', {name: 'Подставить 1,9999 м²'}));
  expect(update.mock.calls[0][0].items[0]).toEqual({...item, quantity: '1.9999'});
  expect(update.mock.calls[0][0].items[1].quantity).toBe('0.0001');
});

test('ambiguous packages never use the first matching plan', () => {
  openHint([row, {...row, workPackage: 'Потолки', toBuy: 30}], [{...item, workPackage: ''}]);
  expect(screen.getByRole('status')).toHaveTextContent('Выберите раздел');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('a disputed receipt asks for review instead of recommending zero', () => {
  openHint([{...row, reviewRequired: true, procurementBlockedReason: 'Сверьте объём поставки', toBuy: 0}]);
  expect(screen.getByRole('status')).toHaveTextContent('Сверьте объём поставки');
  expect(screen.queryByText(/Докупить/)).not.toBeInTheDocument();
});

test('a similar name alone cannot supply a purchase quantity', () => {
  openHint([{...row, name: 'ГКЛВ'}]);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
