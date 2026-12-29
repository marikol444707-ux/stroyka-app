import { buildAccountingSupplierLookup } from './accountingSupplierIdentity';

test('company scope and conflicting supplementary legal identifiers cannot join by shared INN', () => {
  const base = {inn: '1111111111', companyId: 2};
  const cards = [
    {...base, id: 1, kpp: '111111111', ogrn: '1111111111111'},
    {...base, id: 2}, // pending/partial реквизиты must not bridge other cards
    {...base, id: 3, kpp: '222222222', ogrn: '1111111111111'},
    {...base, id: 4, kpp: '111111111', ogrn: '2222222222222'},
    {...base, id: 5, companyId: 3, kpp: '111111111', ogrn: '1111111111111'},
    {...base, id: 6, kpp: '111111111', ogrn: '1111111111111'},
  ];
  const lookup = buildAccountingSupplierLookup(cards);
  expect(lookup(1,{companyId:2},'a').ids).toEqual([1,6]);
  [2,3,4].forEach(id => expect(lookup(id,{companyId:2},'b').ids).toEqual([id]));
  expect(lookup(5,{companyId:3},'x').ids).toEqual([5]);
  expect(lookup(1,{companyId:3},'y').supplier).toBeNull();
});

test('missing company scope and contacts are not proof for grouping', () => {
  const lookup = buildAccountingSupplierLookup([
    {id:1, inn:'1111111111', phone:'123456789', name:'Same'},
    {id:2, inn:'1111111111', phone:'123456789', name:'Same'},
  ]);
  expect(lookup(1,{},'a').ids).toEqual([1]);
  expect(lookup(2,{},'b').ids).toEqual([2]);
  expect(lookup(null,{},'a').key).not.toBe(lookup(null,{},'b').key);
});
