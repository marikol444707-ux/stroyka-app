import {buildCustomerSaleDraft,calculateSaleLines,validateSaleDraft} from './customerSalesDraft';
const profile={companyId:2,fullName:'ООО Учебное',inn:'1234567890',legalAddress:'Адрес',
  kpp:'123456789',bankName:'Учебный банк',bik:'123456789',rs:'12345678901234567890',ks:'12345678901234567891',
  chiefAccountant:'Бухгалтер'};
const project={id:3,companyId:2,name:'Учебный объект'};
const lines=[
  {name:'Работы <x>',unit:'м',quantity:'2,5',price:'122',rate:'22'},
  {name:'Доставка',unit:'усл',quantity:'1',price:'105',rate:'5'},
  {name:'Материалы',unit:'шт',quantity:'3',price:'20',rate:'none'},
];
const draft={number:'42',date:'2026-12-28',customer:'Учебный заказчик',customerInn:'123456789012',
  customerAddress:'Адрес 2',basis:'Договор 12',from:'2026-12-01',to:'2026-12-27',lines};
const input={type:'invoice',profile,companyId:2,project,draft};
test('amounts are calculated in cents with independently selected inclusive rates',()=>{
  const result=calculateSaleLines(lines);
  expect(result).toMatchObject({gross:47000,tax:6000,net:41000});
  expect(result.rows.map(row=>[row.gross,row.tax])).toEqual([[30500,5500],[10500,500],[6000,0]]);
  expect(calculateSaleLines([{...lines[0],quantity:'0,125',price:'1',rate:'0'}]).gross).toBe(13);
});
test.each(['','-1','1e3','1.1234','Infinity','0','1000000000'])('invalid quantity %s is blocked',quantity=>{
  expect(calculateSaleLines([{...lines[0],quantity}])).toBeNull();
});
test.each(['','-1','1e3','20.111','Infinity','0'])('invalid price %s is blocked',price=>{
  expect(calculateSaleLines([{...lines[0],price}])).toBeNull();
});
test('unknown rate or unsafe multiplication cannot be printed',()=>{
  expect(calculateSaleLines([{...lines[0],rate:''}])).toBeNull();
  expect(calculateSaleLines([{...lines[0],quantity:'99999999',price:'999999999999'}])).toBeNull();
});
test('invoice shows own bank and amount, escapes input and does not imply completed receipt',()=>{
  const html=buildCustomerSaleDraft(input);
  expect(html).toContain('Счёт на оплату № 42');
  expect(html).toContain('Учебный банк');
  expect(html).toContain('Главный бухгалтер');
  expect(html).toContain('Работы &lt;x&gt;');
  expect(html).not.toContain('Работы <x>');
  expect(html).toContain('Черновик · не подписан и не проведён');
  expect(html).toContain('470,00');
  expect(html).toContain('60,00');
});
test('services act requires dates and does not need bank requisites',()=>{
  const act={...input,type:'act',profile:{...profile,rs:''}};
  expect(buildCustomerSaleDraft(act)).toContain('Период выполнения');
  expect(buildCustomerSaleDraft(act)).not.toContain('Расчётный счёт');
  expect(validateSaleDraft({...act,draft:{...draft,to:'2026-12-29'}})).toBe(false);
  expect(validateSaleDraft({...act,draft:{...draft,from:'2026-02-31'}})).toBe(false);
});
test('missing company, customer or bank details stop invoice',()=>{
  for(const invalid of [{...input,companyId:1},{...input,profile:{...profile,companyId:1}},
    {...input,project:{...project,companyId:1}},{...input,profile:{...profile,rs:''}},
    {...input,draft:{...draft,customerInn:''}},{...input,draft:{...draft,lines:[]}}]) {
    expect(validateSaleDraft(invalid)).toBe(false);
    expect(()=>buildCustomerSaleDraft(invalid)).toThrow('Проверьте реквизиты');
  }
});

const torgDraft={...draft,shipperMode:'seller',consigneeMode:'other',consigneeName:'Склад <x>',
  consigneeAddress:'Учебный адрес',transportNumber:'ТН-12',transportDate:'2026-12-27',
  lines:[{name:'Товар <x>',unit:'шт',quantity:'2,5',price:'100',rate:'22',okei:'796',code:'А-1',packaging:'Ящик',perPack:'2,5',packs:'1',grossWeight:'3'},
    {name:'Товар 2',unit:'м',quantity:'1,25',price:'10,01',rate:'10'},
    {name:'Товар 3',unit:'шт',quantity:'1',price:'7',rate:'none'}]};
const torgInput={...input,type:'torg12',draft:torgDraft};
test('TORG-12 rounds net line and then exclusive VAT in cents, including fractional quantity and mixed rates',()=>{
  const result=calculateSaleLines(torgDraft.lines,'torg12');
  expect(result.rows.map(r=>[r.net,r.tax,r.gross])).toEqual([[25000,5500,30500],[1251,125,1376],[700,0,700]]);
  expect(result).toMatchObject({net:26951,tax:5625,gross:32576});
  expect(calculateSaleLines([{...torgDraft.lines[0],quantity:'99999999',price:'999999999999'}],'torg12')).toBeNull();
});
test('TORG-12 needs explicit cargo parties and transport document pair',()=>{
  expect(validateSaleDraft(torgInput)).toBe(true);
  for(const partial of [{shipperMode:''},{consigneeAddress:''},{transportDate:''},{transportDate:'2026-02-31'}]) {
    expect(validateSaleDraft({...torgInput,draft:{...torgDraft,...partial}})).toBe(false);
  }
  expect(validateSaleDraft({...torgInput,profile:{...profile,companyId:9}})).toBe(false);
});
test('optional cargo metrics cannot be malformed and are not invented',()=>{
  for(const partial of [{okei:'abcd'},{grossWeight:'-1'},{perPack:'abc'},{packs:'1,5'}]){
    expect(calculateSaleLines([{...torgDraft.lines[0],...partial}],'torg12')).toBeNull();
  }
  expect(calculateSaleLines([torgDraft.lines[1]],'torg12').rows[0]).toMatchObject({code:'',okei:'',packs:'',grossWeight:''});
});
test('TORG-12 contains 15 columns, separate parties and blank signing fields; escaping and net figures are preserved',()=>{
  const html=buildCustomerSaleDraft(torgInput);
  const el=document.createElement('div');el.innerHTML=html;
  expect(el.querySelector('section')).toHaveAttribute('data-print-layout','torg12-landscape');
  expect(el.querySelector('thead tr').cells).toHaveLength(15);
  expect(el.querySelector('tbody tr').cells).toHaveLength(15);
  expect(html).toContain('Грузоотправитель');
  expect(html).toContain('Грузополучатель');
  expect(html).toContain('Склад &lt;x&gt;');
  expect(html).toContain('Товар &lt;x&gt;');
  expect(html).toContain('325,76');
  expect(html).toContain('Груз получил грузополучатель');
  expect(html).toContain('не подписан и не проведён');
  expect(html).not.toContain('Склад <x>');
});

test('new TORG-12 payer is always the buyer even if obsolete separate payer input exists',()=>{
  const html=buildCustomerSaleDraft({...torgInput,draft:{...torgDraft,payerMode:'other',payerName:'Несвязанный плательщик',payerAddress:'Другой адрес'}});
  const el=document.createElement('div');el.innerHTML=html;
  const payer=Array.from(el.querySelectorAll('p')).find(p=>p.textContent.startsWith('Плательщик:'));
  expect(payer).toHaveTextContent('Учебный заказчик');
  expect(html).not.toContain('Несвязанный плательщик');
});

const updDraft={...torgDraft,updStatus:'1',updKind:'goods',updScopeConfirmed:true,
  transferDate:'2026-12-28',acceptDate:'',transferPosition:'Кладовщик',transferPerson:'Учебный сотрудник',
  updAdvanceMode:'yes',updPaymentRefs:'№ 11 от 15.12.2026',updAdvanceRefs:'№ А-1 от 15.12.2026; исправление № 2 от 16.12.2026 <x>',
  updGovernmentId:'ГК-1',lines:torgDraft.lines.map(line=>({...line,okei:line.okei||'796'}))};
const updInput={...input,type:'upd',draft:updDraft};
test('status 1 UPD uses current VAT invoice fields, advance references, independent cargo recipient and correct totals',()=>{
  expect(validateSaleDraft(updInput)).toBe(true);
  expect(calculateSaleLines(updDraft.lines,'upd')).toMatchObject({net:26951,tax:5625,gross:32576});
  const html=buildCustomerSaleDraft({...updInput,draft:{...updDraft,payerName:'Чужой плательщик'}});
  const el=document.createElement('div');el.innerHTML=html;
  expect(el.querySelector('section')).toHaveAttribute('data-print-layout','upd-landscape');
  expect(el.querySelector('thead tr').cells).toHaveLength(20);
  expect(el.querySelector('tbody tr').cells).toHaveLength(20);
  expect(html).toContain('1 — счёт-фактура и передаточный документ');
  expect(html).toContain('Документ об отгрузке (5а)');
  expect(html).toContain('Авансовые счета-фактуры и исправления (5б)');
  expect(html).toContain('А-1 от 15.12.2026; исправление № 2 от 16.12.2026 &lt;x&gt;');
  expect(html).not.toContain('Чужой плательщик');
  expect(html).toContain('Склад &lt;x&gt;');
  expect(html).toContain('325,76');
  expect(html).toContain('не подписан, не проведён, не отправлен');
  expect(html).not.toContain('<x>');
  const noAdvance=buildCustomerSaleDraft({...updInput,draft:{...updDraft,updAdvanceMode:'none'}});
  expect(noAdvance).not.toContain('А-1 от 15.12.2026');
  expect(noAdvance).toContain('Авансовые счета-фактуры и исправления (5б):</b> —');
});
test('status 2 is a primary document only, not a VAT invoice and ignores stale advance fields',()=>{
  const primary={...updInput,draft:{...updDraft,updStatus:'2',updKind:'services',
    shipperMode:'',consigneeMode:'',updAdvanceMode:'',updAdvanceRefs:'НЕ ПЕЧАТАТЬ'}};
  const html=buildCustomerSaleDraft(primary);
  expect(html).toContain('2 — только передаточный документ');
  expect(html).toContain('Передаточная часть');
  expect(html).not.toContain('Счёт-фактура (1)');
  expect(html).not.toContain('(5б)');
  expect(html).not.toContain('НЕ ПЕЧАТАТЬ');
  expect(html).not.toContain('Склад &lt;x&gt;');
  expect(html).toContain('Дата получения / приёмки');
});
test('UPD rejects unsupported or incomplete operations before producing a draft',()=>{
  for(const partial of [{updScopeConfirmed:false},{updStatus:''},{updKind:''},{date:'2026-03-31'},
      {transferDate:'2026-03-31'},{acceptDate:'2026-12-27'},{transferPerson:''},{consigneeMode:''},
      {updAdvanceMode:''},{updPaymentRefs:''},{updAdvanceRefs:''},
      {lines:[{...updDraft.lines[0],okei:''}]},{lines:[{...updDraft.lines[0],rate:'20'}]}]){
    const invalid={...updInput,draft:{...updDraft,...partial}};
    expect(validateSaleDraft(invalid)).toBe(false);
    expect(()=>buildCustomerSaleDraft(invalid)).toThrow('Проверьте реквизиты');
  }
  expect(validateSaleDraft({...updInput,profile:{...profile,companyId:9}})).toBe(false);
  expect(validateSaleDraft({...updInput,profile:{...profile,kpp:''}})).toBe(false);
  expect(validateSaleDraft({...updInput,draft:{...updDraft,customerInn:'1234567890',customerKpp:''}})).toBe(false);
});
test('status 1 IP requires OGRNIP and its confirmed registration date',()=>{
  const ip={...updInput,profile:{...profile,inn:'123456789012',kpp:'',ogrn:'123456789012345'}};
  expect(validateSaleDraft(ip)).toBe(false);
  const completed={...ip,draft:{...updDraft,updOgrnip:'123456789012345',updOgrnipDate:'2024-01-15'}};
  expect(validateSaleDraft(completed)).toBe(true);
  expect(buildCustomerSaleDraft(completed)).toContain('ОГРНИП 123456789012345 от 15.01.2024');
  expect(validateSaleDraft({...completed,draft:{...completed.draft,updOgrnip:'999999999999999'}})).toBe(false);
});
