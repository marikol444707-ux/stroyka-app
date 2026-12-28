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
