import { estimatePackageNames } from './estimatePackageOptions';

test('collects active estimate header, section and row packages within the selected object', () => {
  const estimates = [{
    projectName: 'Школа', status: 'Активная', workPackage: 'Пакет-1',
    sections: [{ workPackage: 'Пакет-2', items: [{ workPackage: 'Пакет-3' }] }],
  }, {
    projectName: 'Другой объект', status: 'Активная', workPackage: 'Чужой',
    sections: [{ items: [{ workPackage: 'Чужая строка' }] }],
  }, {
    projectName: 'Школа', status: 'Черновик', workPackage: 'Основная',
    sectionsLoaded: false, sections: [], workPackages: ['Пакет-4'],
  }];

  expect(estimatePackageNames(estimates, { projectName: 'Школа' }))
    .toEqual(['Основная', 'Пакет-1', 'Пакет-2', 'Пакет-3', 'Пакет-4']);
});
