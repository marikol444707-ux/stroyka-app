import { estimatePackageNames } from './estimatePackageOptions';

test('collects active estimate header, section and row packages within the selected object', () => {
  const estimates = [{
    projectName: 'Школа', status: 'Активная', workPackage: 'Пакет-1',
    sections: [{ workPackage: 'Пакет-2', items: [{ workPackage: 'Пакет-3' }] }],
  }, {
    projectName: 'Другой объект', status: 'Активная', workPackage: 'Чужой',
    sections: [{ items: [{ workPackage: 'Чужая строка' }] }],
  }, { projectName: 'Школа', status: 'Черновик', workPackage: 'Черновик' }];

  expect(estimatePackageNames(estimates, { projectName: 'Школа' }))
    .toEqual(['Пакет-1', 'Пакет-2', 'Пакет-3']);
});
