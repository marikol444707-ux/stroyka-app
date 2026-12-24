import { applyEstimateActivationState } from './estimateUtils';

test('activating a version archives the previous approved estimate in the same folder', () => {
  const previous = {id: 7, projectName: 'Лицей', smetaType: 'Заказчик', workPackage: 'Основная', status: 'Активная'};
  const next = {id: 8, projectName: 'Лицей', smetaType: 'Заказчик', workPackage: 'Основная', status: 'Активная'};
  const otherPackage = {id: 9, projectName: 'Лицей', smetaType: 'Заказчик', workPackage: 'Отделка', status: 'Активная'};
  expect(applyEstimateActivationState([previous, next, otherPackage], next)).toEqual([
    {...previous, status: 'Архив'},
    next,
    otherPackage,
  ]);
});
