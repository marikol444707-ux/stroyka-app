import { workOrderLabel } from './workOrderLabel';

test('an assigned estimate line shows its order number', () => {
  expect(workOrderLabel({ contractId: 34 })).toBe('Наряд №34');
  expect(workOrderLabel({})).toBe('');
});
