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
