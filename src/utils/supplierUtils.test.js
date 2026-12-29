import {
  hasSupplierLegalIdentity,
  groupSuppliers,
  groupCompanySuppliers,
  pickSupplierAccountGroup,
  invoiceSupplierOptions,
  supplierNameDuplicateReason,
  supplierMatchesRecord,
  supplierReviewInfo,
  supplierSourceInfo,
  warehouseInvoiceDocumentKey,
} from './supplierUtils';

describe('hasSupplierLegalIdentity', () => {
  it('accepts only INN or OGRN lengths used for a new supplier card', () => {
    expect(hasSupplierLegalIdentity({ inn: '2312254452' })).toBe(true);
    expect(hasSupplierLegalIdentity({ inn: '123' })).toBe(false);
    expect(hasSupplierLegalIdentity({ ogrn: '1162375052839' })).toBe(true);
    expect(hasSupplierLegalIdentity({ ogrn: '123' })).toBe(false);
    expect(hasSupplierLegalIdentity({ email: 'supplier@example.test' })).toBe(false);
  });
});

describe('groupSuppliers', () => {
  it('keeps request and recommendation flags when linked supplier cards are merged', () => {
    const [group] = groupSuppliers([
      {
        id: 17,
        name: 'АО «САТУРН ЮГ»',
        inn: '2635000000',
        alreadyRequested: false,
        aiRecommend: false,
        deliveriesCount: 1,
      },
      {
        id: 25,
        name: 'ООО Сатурн',
        inn: '2635000000',
        alreadyRequested: true,
        aiRecommend: true,
        deliveriesCount: 4,
      },
    ]);

    expect(group._supplierIds).toEqual([17, 25]);
    expect(group.alreadyRequested).toBe(true);
    expect(group.aiRecommend).toBe(true);
    expect(group.deliveriesCount).toBe(4);
  });

  it('keeps the most complete display name for legacy strong-identity groups', () => {
    const [group] = groupSuppliers([
      { id: 17, name: 'Сатурн', inn: '2635000000' },
      { id: 25, name: 'АО «САТУРН ЮГ»', inn: '2635000000' },
    ]);

    expect(group.name).toBe('АО «САТУРН ЮГ»');
  });

  it('matches documents to any supplier id in a duplicate group', () => {
    const [group] = groupSuppliers([
      { id: 17, name: 'АО «САТУРН ЮГ»', inn: '2635000000' },
      { id: 25, name: 'САТУРН ЮГ из накладной', inn: '2635000000' },
    ]);

    expect(supplierMatchesRecord(group, { supplierId: 25 })).toBe(true);
    expect(supplierMatchesRecord(group, { supplierName: 'АО Сатурн Юг' })).toBe(true);
    expect(supplierMatchesRecord(group, { supplierId: 99, supplierName: 'Другой поставщик' })).toBe(false);
  });

  it('does not attach an id-less document by a fuzzy supplier name', () => {
    const [group] = groupSuppliers([{ id: 17, name: 'ООО Альянс' }]);

    expect(supplierMatchesRecord(group, { supplierName: 'ООО Альянс Строй' })).toBe(false);
    expect(supplierMatchesRecord(group, { supplierName: 'ООО «Альянс»' })).toBe(true);
  });

  it('keeps legacy display selection when only one row has singleton server metadata', () => {
    const [group] = groupSuppliers([
      { id: 1, name: 'Сатурн', inn: '2635000000', relatedSupplierIds: [1], canonicalSupplierId: 1 },
      { id: 2, name: 'АО «САТУРН ЮГ»', inn: '2635000000' },
    ]);

    expect(group.name).toBe('АО «САТУРН ЮГ»');
  });

  it.each([
    ['legacy first', [
      { id: 99, name: 'Сатурн legacy', inn: '2635000000' },
      { id: 17, name: 'АО «САТУРН ЮГ»', inn: '2635000000', relatedSupplierIds: [17, 25], canonicalSupplierId: 17 },
      { id: 25, name: 'Сатурн из накладной', relatedSupplierIds: [17, 25], canonicalSupplierId: 17 },
    ]],
    ['server relation first', [
      { id: 17, name: 'АО «САТУРН ЮГ»', inn: '2635000000', relatedSupplierIds: [17, 25], canonicalSupplierId: 17 },
      { id: 25, name: 'Сатурн из накладной', relatedSupplierIds: [17, 25], canonicalSupplierId: 17 },
      { id: 99, name: 'Сатурн legacy', inn: '2635000000' },
    ]],
  ])('merges mixed server and legacy identity rows regardless of order: %s', (_label, rows) => {
    const groups = groupSuppliers(rows);

    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe(17);
    expect(groups[0].name).toBe('АО «САТУРН ЮГ»');
    expect(groups[0]._supplierIds).toEqual([17, 25, 99]);
  });

  it('does not merge supplier cards by name alone', () => {
    const groups = groupSuppliers([
      { id: 17, name: 'АО «САТУРН ЮГ»', sourceType: 'manual' },
      { id: 25, name: 'ООО Сатурн Юг', sourceType: 'warehouse_invoice' },
    ]);

    expect(groups).toHaveLength(2);
    expect(groups.map(group => group._supplierIds)).toEqual([[17], [25]]);
  });

  it('merges manually linked supplier cards from server relation metadata', () => {
    const groups = groupSuppliers([
      {
        id: 51,
        name: 'АО ТД Электромонтаж',
        relatedSupplierIds: [51, 52],
        canonicalSupplierId: 51,
        duplicateCount: 2,
      },
      {
        id: 52,
        name: 'АО "ТД "Электротехмонтаж"',
        relatedSupplierIds: [51, 52],
        canonicalSupplierId: 51,
        duplicateCount: 2,
      },
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe(51);
    expect(groups[0].name).toBe('АО ТД Электромонтаж');
    expect(groups[0]._supplierIds).toEqual([51, 52]);
    expect(groups[0]._duplicateCount).toBe(2);
  });

  it('uses the server canonical supplier even when the duplicate is listed first', () => {
    const groups = groupSuppliers([
      {
        id: 12,
        name: 'ИП Литашов Денис Владимирович',
        relatedSupplierIds: [11, 12],
        canonicalSupplierId: 11,
      },
      {
        id: 11,
        name: 'ИП Литашов Д. В., ИНН 261908121534',
        inn: '261908121534',
        relatedSupplierIds: [11, 12],
        canonicalSupplierId: 11,
      },
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe(11);
    expect(groups[0].name).toBe('ИП Литашов Д. В., ИНН 261908121534');
    expect(groups[0].inn).toBe('261908121534');
  });

  it('flags name-only supplier cards as possible duplicates for manual review', () => {
    const reason = supplierNameDuplicateReason(
      { id: 17, name: 'АО «САТУРН ЮГ»' },
      { id: 25, name: 'ООО Сатурн Юг из накладной' },
    );

    expect(reason).toBe('совпадает название');
  });

  it('strips OCR requisites before comparing supplier names', () => {
    const reason = supplierNameDuplicateReason(
      { id: 41, name: 'ИП Литашов Д. В., ИНН 261908121534, 357906, Ставропольский край, м.о. Советский, с Нины, ул Комсомольская, д. 82а, тел.: +7-988-114-32-26' },
      { id: 42, name: 'ООО ПКФ "ЭВЕРЕСТ", ИНН 2635045921, КПП 263501001, 355014, Ставропольский край, г Ставрополь, пр-д 4 Юго-Западный, дом 5' },
    );

    expect(reason).toBe('');
  });

  it('flags contractor initials and full person name as possible duplicate', () => {
    const reason = supplierNameDuplicateReason(
      { id: 41, name: 'ИП Литашов Д. В., ИНН 261908121534, 357906, Ставропольский край, м.о. Советский, с Нины, ул Комсомольская, д. 82а, тел.: +7-988-114-32-26' },
      { id: 42, name: 'ИП Литашов Денис Владимирович' },
    );

    expect(reason).toBe('похожее ФИО');
  });

  it('does not flag different electro suppliers by a shared root only', () => {
    const reason = supplierNameDuplicateReason(
      { id: 51, name: 'АО ТД Электромонтаж' },
      { id: 52, name: 'АО "ТД "Электротехмонтаж"' },
    );

    expect(reason).toBe('');
  });

  it('summarizes supplier source using linked account and warehouse evidence', () => {
    const [group] = groupSuppliers([
      { id: 17, name: 'АО «САТУРН ЮГ»', inn: '2635000000', sourceType: 'manual', sourceDetail: 'добавил директор' },
      { id: 25, name: 'САТУРН ЮГ', inn: '2635000000', user_id: 44, source_type: 'linked_account' },
    ]);

    const info = supplierSourceInfo(group, { warehouseInvoices: [{ id: 3 }] });

    expect(info.primary).toBe('warehouse_invoice');
    expect(info.types).toEqual(expect.arrayContaining(['manual', 'linked_account', 'warehouse_invoice']));
    expect(info.filterTypes).toEqual(expect.arrayContaining(['warehouse_invoice', 'linked_account']));
  });

  it('marks invoice-only supplier without strong identity for manual review', () => {
    const [group] = groupSuppliers([
      { id: 25, name: 'САТУРН ЮГ из накладной', sourceType: 'warehouse_invoice', status: 'Нужно уточнение' },
    ]);

    const review = supplierReviewInfo(group, { warehouseInvoices: [{ id: 3 }] });

    expect(review.needsReview).toBe(true);
    expect(review.reasons).toEqual(expect.arrayContaining([
      'карточка в статусе "Нужно уточнение"',
      'создан из накладной без ИНН/ОГРН/email/телефона',
    ]));
  });

  it('does not mark linked supplier with strong identity as review-only', () => {
    const [group] = groupSuppliers([
      { id: 17, name: 'АО «САТУРН ЮГ»', inn: '2635000000', sourceType: 'invite_link', user_id: 44, status: 'Активный' },
    ]);

    const review = supplierReviewInfo(group, {});

    expect(review.needsReview).toBe(false);
    expect(review.reasons).toEqual([]);
  });

  it('marks merged duplicate supplier cards for manual review', () => {
    const [group] = groupSuppliers([
      { id: 17, name: 'АО «САТУРН ЮГ»', inn: '2635000000', sourceType: 'warehouse_invoice' },
      { id: 25, name: 'САТУРН ЮГ', inn: '2635000000', sourceType: 'warehouse_invoice' },
    ]);

    const review = supplierReviewInfo(group, { warehouseInvoices: [{ id: 3 }] });

    expect(group._duplicateCount).toBe(2);
    expect(review.needsReview).toBe(true);
    expect(review.reasons).toEqual(expect.arrayContaining([
      'есть объединённые дубли карточек',
    ]));
  });
});

describe('warehouseInvoiceDocumentKey', () => {
  const baseInvoice = {
    number: '323/3091032',
    date: '2026-05-18',
    project: 'Кисловодск Лицей 4',
    totalWithVat: 148111.33,
    items: [
      { name: 'Кабель ВВГнг-LS 3х2.5', unit: 'м', quantity: 100, price: 1481.1133 },
    ],
  };

  it('deduplicates the same warehouse invoice when OCR reads supplier names differently', () => {
    const first = warehouseInvoiceDocumentKey({
      ...baseInvoice,
      supplierName: 'ООО "АЛЬЯНСПРОМСТРОЙ"',
    });
    const second = warehouseInvoiceDocumentKey({
      ...baseInvoice,
      supplierName: 'АО ТД Электромонтаж',
    });

    expect(second).toBe(first);
  });

  it('keeps invoices separate when the amount and items differ', () => {
    const first = warehouseInvoiceDocumentKey(baseInvoice);
    const second = warehouseInvoiceDocumentKey({
      ...baseInvoice,
      totalWithVat: 200000,
      items: [{ name: 'Труба ПВХ', unit: 'шт', quantity: 10, price: 20000 }],
    });

    expect(second).not.toBe(first);
  });
});


describe('company-confirmed supplier groups', () => {
  const primary = {id:12,companyId:2,companySupplierLinkId:21,name:'Основной',inn:'1234567890',
    canonicalSupplierId:12,relatedSupplierIds:[4,12],rating:1,phone:'',relationshipVersion:7};
  const source = {id:4,companyId:2,companySupplierLinkId:20,name:'Из накладной',inn:'1234567890',
    canonicalSupplierId:12,relatedSupplierIds:[4,12],rating:5,phone:'старый контакт',relationshipVersion:3};
  it('collapses only confirmed same-company relations and retains original IDs without changing canonical fields', () => {
    const original = JSON.stringify([source,primary]);
    const [group] = groupCompanySuppliers([source,primary]);
    expect(group.id).toBe(12);
    expect(group._supplierIds).toEqual([4,12]);
    expect(supplierReviewInfo(group).needsReview).toBe(false);
    expect(group._supplierNames).toEqual(expect.arrayContaining(['Основной','Из накладной']));
    expect(group).toMatchObject({phone:'',rating:1,relationshipVersion:7,companySupplierLinkId:21});
    expect(JSON.stringify([source,primary])).toBe(original);
  });
  it('does not implicitly merge by INN, contact or name, including singleton server metadata', () => {
    const rows = [4,12].map(id=>({...primary,id,canonicalSupplierId:id,relatedSupplierIds:[id]}));
    expect(groupCompanySuppliers(rows)).toHaveLength(2);
  });
  it('does not use foreign-company or missing canonical targets for history matching', () => {
    const groups = groupCompanySuppliers([source,{...primary,companyId:3}]);
    expect(groups).toHaveLength(2);
    expect(groups.find(group=>group.id===4)._supplierIds).toEqual([4]);
    const [missing] = groupCompanySuppliers([source]);
    expect(missing._supplierIds).toEqual([4]);
  });
  it('does not fold conflicting/cyclic metadata', () => {
    const groups = groupCompanySuppliers([{...source,canonicalSupplierId:12}, {...primary,canonicalSupplierId:4}]);
    expect(groups).toHaveLength(2);
    expect(groups.map(group=>group._supplierIds)).toEqual(expect.arrayContaining([[4],[12]]));
  });
  it('uses IDs, not same names, and rejects explicitly foreign-company records', () => {
    const [group] = groupCompanySuppliers([source,primary]);
    expect(supplierMatchesRecord(group,{supplierId:4,companyId:2})).toBe(true);
    expect(supplierMatchesRecord(group,{supplierId:12})).toBe(true);
    expect(supplierMatchesRecord(group,{supplierId:4,companyId:3})).toBe(false);
    expect(supplierMatchesRecord(group,{supplierId:99,supplierName:'Основной'})).toBe(false);
    expect(supplierMatchesRecord(group,{supplierName:'Основной'})).toBe(false);
  });
});

test('invoice supplier list keeps this company and does not break when it is empty', () => {
  expect(invoiceSupplierOptions([], [], 1)).toEqual([]);
  const options = invoiceSupplierOptions(
    [{ id: 7, companyId: 1, name: 'Свой поставщик' }, { id: 8, companyId: 2, name: 'Эверест' }],
    [{ id: 3, companyId: 1, name: 'Контрагент QA-01' }, { id: 4, companyId: 2, name: 'Чужой контрагент' }],
    1,
  );
  expect(options.map(row => row.name).sort()).toEqual(['Контрагент QA-01', 'Свой поставщик']);
});


describe('distinct legal supplier identity in all display groups', () => {
  const a = {id: 101, companyId: 7, name: 'ООО Альфа', inn: '1234567890', phone: '+79000000001', email: 'office@example.test'};
  const b = {id: 102, companyId: 7, name: 'ООО Альфа', inn: '2345678901', phone: '+79000000001', email: 'office@example.test'};
  const ids = groups => groups.map(group => group._supplierIds).sort((x,y) => x[0]-y[0]);
  it.each([[a,b],[b,a]])('never joins different INNs despite shared phone, email and name', (...rows) => {
    const snapshot = JSON.stringify(rows);
    expect(ids(groupSuppliers(rows))).toEqual([[101],[102]]);
    expect(ids(groupCompanySuppliers(rows))).toEqual([[101],[102]]);
    expect(supplierNameDuplicateReason(a,b)).toBe('');
    expect(JSON.stringify(rows)).toBe(snapshot);
  });
  it('does not join contact-only cards or a contact-only bridge between two INNs', () => {
    const bridge = {...a,id:103,inn:'',name:'Общий контакт'};
    const other = {...bridge,id:104};
    expect(ids(groupSuppliers([a,bridge,b,other]))).toEqual([[101],[102],[103],[104]]);
  });
  it('merges compatible legacy INNs only within the same company scope', () => {
    expect(ids(groupSuppliers([a,{...a,id:103,phone:'другой'},{...a,id:104,companyId:8}]))).toEqual([[101,103],[104]]);
  });
  it('does not let a shared OGRN bridge different INNs or a missing INN', () => {
    const ogrn = '1234567890123';
    const rows = [{...a,ogrn},{...b,ogrn},{...a,id:103,inn:'',ogrn},{...b,id:104,inn:'',ogrn}];
    expect(ids(groupSuppliers(rows))).toEqual([[101],[102],[103,104]]);
  });
  it('does not honor conflicting relation identifiers across differing INNs', () => {
    const rows = [a,b].map(row=>({...row,canonicalSupplierId:101,relatedSupplierIds:[101,102]}));
    expect(ids(groupSuppliers(rows))).toEqual([[101],[102]]);
    expect(ids(groupCompanySuppliers(rows))).toEqual([[101],[102]]);
  });
  it('does not copy IDs from a foreign-company relation into an unrelated group', () => {
    const rows = [{...a,relatedSupplierIds:[101,102],canonicalSupplierId:102},{...b,companyId:9}];
    expect(ids(groupSuppliers(rows))).toEqual([[101],[102]]);
  });
  it('chooses a uniquely linked cabinet before shared contact hints', () => {
    const groups = groupSuppliers([{...a,userId:2},{...b,userId:3}]);
    expect(pickSupplierAccountGroup(groups,3,()=>true).id).toBe(102);
    expect(pickSupplierAccountGroup(groups,4,()=>true)).toBeNull();
    expect(pickSupplierAccountGroup(groupSuppliers([a,b]),4,()=>true)).toBeNull();
    expect(pickSupplierAccountGroup(groupSuppliers([a]),4,()=>false).id).toBe(101);
  });
  it('does not match another explicit supplier id or conflicting known INN by same name', () => {
    const [group] = groupSuppliers([a]);
    expect(supplierMatchesRecord(group,{supplierId:102,supplierName:a.name})).toBe(false);
    expect(supplierMatchesRecord(group,{supplierInn:b.inn,supplierName:a.name})).toBe(false);
    expect(supplierMatchesRecord(group,{supplierId:a.id,companyId:8})).toBe(false);
    expect(supplierMatchesRecord(group,{supplierId:a.id,companyId:a.companyId})).toBe(true);
  });
  it('invoice supplier options keep distinct firms with the same contact', () => {
    expect(ids(invoiceSupplierOptions([a], [b], 7))).toEqual([[101],[102]]);
  });
});