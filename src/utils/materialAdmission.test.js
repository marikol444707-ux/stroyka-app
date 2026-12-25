import { admittedStockQty, inspectionAdmission } from './materialAdmission';

const project = { id: 9, companyId: 2, name: 'Школа' };
const material = { name: 'Кабель', unit: 'м', workPackage: 'Основная', quantity: 10 };

test('pending inspection quantity is not usable stock', () => {
  const result = inspectionAdmission({
    project, material, stockQty: 10,
    inspections: [{ companyId: 2, projectId: 9, materialName: 'Кабель', unit: 'м', workPackage: 'Основная', quantity: 10, inspected: false }],
  });
  expect(result.usable).toBe(0);
  expect(result.reason).toMatch(/входного контроля/);
});

test('rejected quality quantity is not usable stock', () => {
  expect(admittedStockQty({
    project, material, stockQty: 4,
    inspections: [{ companyId: 2, projectId: 9, materialName: 'Кабель', unit: 'м', quantity: 4, inspected: true, visualInspectionResult: 'Не соответствует' }],
  })).toBe(0);
});

test('disposed rejected remainder does not hide accepted stock', () => {
  expect(admittedStockQty({
    project, material, stockQty: 5,
    inspections: [
      { companyId: 2, projectId: 9, materialName: 'Кабель', unit: 'м', workPackage: 'Основная', quantity: 5, remainingQuantity: 0, inspected: true, visualInspectionResult: 'Не соответствует' },
      { companyId: 2, projectId: 9, materialName: 'Кабель', unit: 'м', workPackage: 'Основная', quantity: 5, remainingQuantity: 5, inspected: true, visualInspectionResult: 'Соответствует' },
    ],
  })).toBe(5);
});

test('admitted quantity stays usable and foreign rows are ignored', () => {
  expect(admittedStockQty({
    project, material, stockQty: 10,
    inspections: [
      { companyId: 2, projectId: 9, materialName: 'Кабель', unit: 'м', workPackage: 'Основная', quantity: 6, inspected: true, visualInspectionResult: 'Соответствует' },
      { companyId: 3, projectId: 9, materialName: 'Кабель', unit: 'м', quantity: 10, inspected: false },
    ],
  })).toBe(10);
});
