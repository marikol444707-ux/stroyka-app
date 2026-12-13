import {applyConfirmedEstimateStatuses} from './estimateSaveClient';

test('переименование и архивирование сохраняют строки и новую ревизию', () => {
  const list = [{id: 7, revision: 1, name: 'Смета', sections: [{items: []}]}];
  const change = {id: 7, previousRevision: 1, revision: 2, name: 'Редакция', status: 'Архив'};
  expect(applyConfirmedEstimateStatuses(list, list, [change])).toEqual([
    {...list[0], revision: 2, name: 'Редакция', status: 'Архив'}
  ]);
});
