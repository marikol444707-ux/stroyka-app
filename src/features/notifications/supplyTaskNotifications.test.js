import {supplyTaskNotifications} from './supplyTaskNotifications';

const ctx = role => ({mode:'company', selectedCompanyId:4, selectedCompany:{companyId:4, role, assignedProjects:['Учебный']}});
const actor = {id:5, role:'директор'};
const pending = {id:889, companyId:4, materialName:'Штукатурка', project:'Учебный', status:'Подтверждена прорабом', prorabConfirmedAt:'2026-12-10'};
const approved = {...pending, status:'Утверждена', directorApprovedAt:'2026-12-10'};

test('director sees the pending approval and the action disappears after approval', () => {
  expect(supplyTaskNotifications([pending], actor, ctx('директор'))).toEqual([expect.objectContaining({
    recipientUserId:5, supplyRequestId:889, supplyTaskTab:'inbox', text:expect.stringContaining('утвердить'),
  })]);
  expect(supplyTaskNotifications([approved], actor, ctx('директор'))).toEqual([]);
});

test('supply specialist only sees approved requests not yet sent to a supplier', () => {
  expect(supplyTaskNotifications([pending], actor, ctx('снабженец'))).toEqual([]);
  expect(supplyTaskNotifications([{...approved, project:'Другой объект'}], actor, ctx('снабженец'))).toEqual([]);
  expect(supplyTaskNotifications([approved], actor, ctx('снабженец'))).toEqual([expect.objectContaining({
    supplyTaskTab:'approved', supplyRequestId:889, text:expect.stringContaining('запросить КП'),
  })]);
  expect(supplyTaskNotifications([{...approved, status:'КП запрошены'}], actor, ctx('снабженец'))).toEqual([]);
  expect(supplyTaskNotifications([{...approved, selectedSuppliers:[7]}], actor, ctx('снабженец'))).toEqual([]);
});

test('old rows from another company, loading or read-only context do not create tasks', () => {
  expect(supplyTaskNotifications([{...pending, companyId:8}], actor, ctx('директор'))).toEqual([]);
  expect(supplyTaskNotifications([pending], actor, ctx('кладовщик'))).toEqual([]);
  expect(supplyTaskNotifications([pending], actor, {...ctx('директор'), loading:true})).toEqual([]);
  expect(supplyTaskNotifications([pending], actor, {...ctx('директор'), selectedCompany:{companyId:4, role:'директор', readOnly:true}})).toEqual([]);
  expect(supplyTaskNotifications([pending], actor, {...ctx('директор'), selectedCompany:null})).toEqual([]);
});

test.each([['прораб', 'all'], ['мастер', 'mine'], ['бригадир', 'mine'], ['субподрядчик', 'mine']])(
  'only the exact %s author sees the decision and can open it', (role, tab) => {
    const user = {id: 5, name: 'Иван', role};
    const own = {...approved, requestedById: 5, createdBy: user.name};
    for (const status of ['Утверждена', 'Отклонена', 'КП запрошены']) {
      const rows = [{...own, status}, {...own, id: 890, requestedById: 8},
        {...own, id: 891, requestedById: null}, {...own, id: 892, companyId: 9}];
      const result = supplyTaskNotifications(rows, user, ctx(role));
      expect(result).toEqual([expect.objectContaining({supplyDecision: true,
        recipientUserId: 5, supplyRequestId: 889, supplyTaskTab: tab, text: expect.stringContaining(status)})]);
    }
    expect(supplyTaskNotifications([{...own, status: 'Новая'}], user, ctx(role))).toEqual([]);
    expect(supplyTaskNotifications([own], {...user, supportDataSession: true}, ctx(role))).toEqual([]);
    expect(supplyTaskNotifications([own], user, {...ctx(role), mode: 'all_companies'})).toEqual([]);
    expect(supplyTaskNotifications([own], user, ctx('поставщик'))).toEqual([]);
  });

test('foreman sees only incoming crew requests within their project awaiting confirmation', () => {
  const incoming = {...pending, status:'Новая', requestedByRole:'мастер', requestedById:8, prorabConfirmedAt:null};
  const others = [{requestedById:5}, {requestedById:null}, {requestedByRole:'директор'}, {outsideEstimate:true},
    {project:'Другой'}, {companyId:8}, {prorabConfirmedAt:'2026-12-12'}].map(change => ({...incoming, ...change}));
  expect(supplyTaskNotifications([incoming,...others], actor, ctx('прораб'))).toEqual([
    expect.objectContaining({supplyRequestId:889, supplyTaskTab:'inbox', recipientUserId:5}),
  ]);
});

test('quote notification requires an accessible matching request and disappears after selection', () => {
  const row = {...approved, status:'КП запрошены'};
  const offer = {companyId:4, id:89, status:'Получено', requestId:889};
  const notes = (role, rows, offers) => supplyTaskNotifications(rows, actor, ctx(role), {offers});
  for (const role of ['директор','зам_директора','снабженец']) {
    expect(notes(role,[row],[offer])).toEqual([expect.objectContaining({supplyRequestId:889, supplyTaskTab:'all'})]);
    expect(notes(role,[row],[offer,{...offer,id:90,status:'Утверждено'}])).toEqual([]);
    expect(notes(role,[],[offer])).toEqual([]);
    expect(notes(role,[row],[{...offer,companyId:9}])).toEqual([]);
  }
  expect(notes('снабженец',[{...row,project:'Чужой'}],[offer])).toEqual([]);
  expect(notes('прораб',[row],[offer])).toEqual([]);
});

test('accountant can open a pending invoice without exposing its amount in the bell', () => {
  const invoice = {companyId:4,id:71,status:'На утверждении',supplierName:'А',invoiceNumber:'QA-1',projectName:'Учебный',amount:12345};
  const invoices = [invoice,{...invoice,companyId:9},{...invoice,status:'Оплачен'}];
  const notes = supplyTaskNotifications([], actor, ctx('бухгалтер'), {invoices});
  expect(notes).toEqual([expect.objectContaining({supplyInvoiceId:71,supplyTaskTab:'invoices',invoiceNumber:'QA-1',invoiceProject:'Учебный'})]);
  expect(notes[0].text).not.toContain('12345');
  expect(supplyTaskNotifications([], actor, ctx('кладовщик'), {invoices})).toEqual([]);
});

test.each(['кладовщик','прораб'])('%s sees shipments in transit only on assigned projects', role => {
  const shipping = {id:12,companyId:4,status:'В пути',project:'Учебный'};
  const deliveries = [shipping, {...shipping,project:'Чужой'}, {...shipping,companyId:1}, {...shipping,receivedAt:'2026-12-12'}];
  expect(supplyTaskNotifications([], actor, ctx(role), {deliveries})).toEqual([
    expect.objectContaining({supplyDeliveryId:12,supplyTaskTab:'deliveries',type:'delivery'}),
  ]);
});

test('the author learns that their own shipment is in transit without a second foreman alert', () => {
  const row = {...approved,requestedById:actor.id,status:'В пути'};
  expect(supplyTaskNotifications([row],actor,ctx('мастер'))).toEqual([
    expect.objectContaining({supplyTaskTab:'mine',text:expect.stringContaining('В пути')}),
  ]);
  expect(supplyTaskNotifications([row],actor,ctx('прораб'))).toEqual([]);
});

test('claims follow the delivery, company, project and revision until resolution', () => {
  const base = {id:91,companyId:4,project:'Учебный',status:'Открыта',version:1,deliveryId:17};
  const notes = (role,change={}) => supplyTaskNotifications([],actor,ctx(role),{claims:[{...base,...change}]});
  for (const role of ['директор','зам_директора','снабженец','прораб','кладовщик']) {
    expect(notes(role)).toEqual([expect.objectContaining({type:'delivery',supplyDeliveryId:17,supplyTaskTab:'deliveries'})]);
    expect(notes(role,{version:2})[0].id).not.toBe(notes(role)[0].id);
    expect(notes(role,{companyId:7})).toEqual([]);
    expect(notes(role,{status:'Решена'})).toEqual([]);
  }
  expect(notes('снабженец',{project:'Другой'})).toEqual([]);
  expect(notes('мастер')).toEqual([]);
});
