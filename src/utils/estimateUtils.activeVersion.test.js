import { applyEstimateActivationState, estimateGroupKey, estimateKindLabel, estimatePackage } from './estimateUtils';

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

test('service estimate type codes are shown in Russian', () => {
  expect(estimateKindLabel({ smetaType: 'work' })).toBe('Работы');
  expect(estimateKindLabel({ smetaType: 'Заказчик' })).toBe('Заказчик');
});

test('whitespace and empty work packages belong to the same current folder', () => {
  expect(estimatePackage({workPackage: ' Основная '})).toBe('Основная');
  expect(estimatePackage({workPackage: ''})).toBe('Основная');
  expect(estimatePackage({workPackage: null})).toBe('Основная');
  expect(estimateGroupKey({projectName: 'Лицей', smetaType: 'Заказчик', workPackage: ' Основная '}))
    .toBe(estimateGroupKey({projectName: 'Лицей', smetaType: 'Заказчик', workPackage: 'Основная'}));
});
