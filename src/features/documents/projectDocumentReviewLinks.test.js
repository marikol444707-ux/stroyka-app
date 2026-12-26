import { projectDocumentReviewLinks, projectDocumentReworkLinks } from './projectDocumentReviewLinks';
import { createNotificationActions } from '../notifications/notificationActions';
import { markNotificationsRead, notificationPageForType } from '../../utils/notificationUtils';

const user={id:7,role:'директор',companyId:12};
const context={mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,role:'директор'}};
const projects=[
  {id:2,companyId:12,name:'Объект'},
  {id:3,companyId:12,name:'Объект'},
  {id:4,companyId:12,name:'Завершённый',status:'Завершён'},
  {id:5,companyId:13,name:'Другая компания'},
];
const doc={id:11,companyId:12,projectId:2,docType:'Договор',number:'Д-1',side:'customer',
  reviewStatus:'На согласовании',contractVersion:3,contentVersion:2};
const links=(rows=[doc],ctx=context,actor=user)=>projectDocumentReviewLinks(rows,projects,actor,ctx);

test('only pending records linked to an active project of the selected company appear once',()=>{
  const result=links([doc,doc,{...doc,id:12,projectId:3},
    {...doc,id:13,companyId:13},{...doc,id:14,projectId:5},{...doc,id:15,projectId:4},
    {...doc,id:16,projectId:null,projectName:'Объект'},{...doc,id:17,archivedAt:'2026-12-24'},
    {...doc,id:18,reviewStatus:'Согласован'},{...doc,id:19,reviewStatus:'Возвращён'},
    {...doc,id:20,reviewStatus:'Черновик'},{...doc,id:21,side:'other'},
    {...doc,id:22,companyId:null}]);
  expect(result.map(row=>[row.documentId,row.projectId])).toEqual([[11,2],[12,3]]);
  expect(result[0]).toMatchObject({recordType:'document',companyId:12,projectId:2,documentId:11,version:3,
    recipientUserId:7,label:'Договор · № Д-1 · версия 3 · ред. 2'});
  expect(notificationPageForType(result[0].type)).toBe('projects');
});

test('the queue is not available in group or unresolved contexts or to roles without existing review actions',()=>{
  const denied=[
    {...context,loading:true},{...context,error:'unavailable'},{...context,mode:'all_companies'},
    {...context,selectedCompany:null},{...context,selectedCompany:{...context.selectedCompany,companyId:13}},
    {...context,selectedCompany:{...context.selectedCompany,readOnly:true}},
    {...context,selectedCompany:{...context.selectedCompany,active:false}},
    {...context,selectedCompany:{...context.selectedCompany,role:'прораб'}},
  ];
  denied.forEach(ctx=>expect(links([doc],ctx)).toEqual([]));
  expect(links([doc],context,{...user,role:'бухгалтер'})).toEqual([]);
  expect(links([doc],context,{...user,supportDataSession:true})).toEqual([]);
  expect(links([doc],{...context,selectedCompany:{...context.selectedCompany,role:'зам_директора'}},
    {...user,role:'зам_директора'})).toHaveLength(1);
});

test('notification and dashboard reference the same revision, with receipts only and no task creation',()=>{
  const first=links();
  const feed=alerts=>createNotificationActions({user,reviewAlerts:alerts}).myNotifications([]);
  expect(feed([...first,...first])).toHaveLength(1);
  expect(feed(first)[0].documentId).toBe(doc.id);
  const receipts=markNotificationsRead([],first);
  expect(receipts).toEqual([{id:first[0].id,eventRead:true,read:true}]);
  const read=alerts=>createNotificationActions({user,reviewAlerts:alerts}).myNotifications(receipts);
  expect(read(links())[0].read).toBe(true);
  expect(read(links([{...doc,reviewStatus:'Возвращён'}]))).toEqual([]);
  expect(read(links([{...doc,reviewStatus:'Согласован'}]))).toEqual([]);
  const next=read(links([{...doc,contentVersion:3}]));
  expect(next).toHaveLength(1);
  expect(next[0].read).toBe(false);
  expect(next[0].documentId).toBe(doc.id);
});

const foreman={id:8,role:'прораб',companyId:12,assignedProjects:['Объект']};
const foremanContext={...context,selectedCompany:{companyId:12,role:'прораб'}};
const returned={...doc,reviewStatus:'Возвращён',reviewAssigneeId:8,createdByUserId:7,
  reviewReason:'Уточнить объём',reviewDueAt:'2026-12-30'};
const rework=(rows=[returned],ctx=foremanContext,actor=foreman)=>
  projectDocumentReworkLinks(rows,projects,actor,ctx);

test('my rework is the same authorized document, assigned by ID; creator is only a legacy fallback',()=>{
  const rows=rework([returned,returned,
    {...returned,id:12,reviewAssigneeId:7,createdByUserId:8},
    {...returned,id:13,reviewAssigneeId:null,createdByUserId:8},
    {...returned,id:14,reviewAssigneeId:'bad',createdByUserId:8},
    {...returned,id:15,reviewAssigneeId:null,createdByUserId:null},
    {...returned,id:16,reviewAssigneeId:null,createdByUserId:7},
    {...returned,id:17,companyId:13},{...returned,id:18,projectId:5},
    {...returned,id:19,projectId:4},{...returned,id:20,projectId:null},
    {...returned,id:21,signStatus:'Аннулирован'},
    {...returned,id:22,archivedAt:'2026-12-24'}, {...returned,id:23,reviewStatus:'Согласован'}]);
  expect(rows.map(row=>row.documentId)).toEqual([11,13]);
  expect(rows[0]).toMatchObject({type:'documentRework',recordType:'document',documentId:11,
    projectId:2,companyId:12,version:3,recipientUserId:8,reason:'Уточнить объём',dueAt:'2026-12-30'});
  expect(rows[0].text).toContain('Уточнить объём');
  expect(rows[0].text).toContain('2026-12-30');
  expect(notificationPageForType(rows[0].type)).toBe('projects');
  expect(projectDocumentReviewLinks([returned],projects,user,context)).toEqual([]);
  expect(projectDocumentReworkLinks([returned],projects,user,context)).toEqual([]);
});

test('return list disappears when project assignment, company context or relevant role no longer matches',()=>{
  expect(rework([returned],foremanContext,{...foreman,assignedProjects:['Другой объект']})).toEqual([]);
  for (const ctx of [
    {...foremanContext,loading:true},{...foremanContext,error:'unavailable'},
    {...foremanContext,mode:'all_companies'},
    {...foremanContext,selectedCompany:null},
    {...foremanContext,selectedCompany:{...foremanContext.selectedCompany,active:false}},
    {...foremanContext,selectedCompany:{...foremanContext.selectedCompany,readOnly:true}},
    {...foremanContext,selectedCompany:{...foremanContext.selectedCompany,role:'директор'}},
  ]) expect(rework([returned],ctx)).toEqual([]);
  expect(rework([returned],foremanContext,{...foreman,supportDataSession:true})).toEqual([]);
  for (const role of ['заказчик','поставщик','стройконтроль','бухгалтер','мастер','platform_support']) {
    expect(rework([returned],{...foremanContext,selectedCompany:{companyId:12,role}},{...foreman,role})).toEqual([]);
  }
});

test('foreman receives just the addressed return in existing feed and receipts do not duplicate records',()=>{
  const alerts=rework();
  const feed=(rows,stored=[])=>createNotificationActions({user:foreman,reviewAlerts:rows}).myNotifications(stored);
  const other={...alerts[0],id:'another',recipientUserId:9};
  const unaddressed={...alerts[0],id:'unaddressed',recipientUserId:undefined};
  expect(feed([...alerts,...alerts,other,unaddressed])).toEqual(alerts);
  const receipts=markNotificationsRead([],alerts);
  expect(receipts).toEqual([{id:alerts[0].id,eventRead:true,read:true}]);
  expect(feed(rework(),receipts)[0].read).toBe(true);
  for (const reviewStatus of ['Черновик','На согласовании','Согласован']) {
    expect(feed(rework([{...returned,reviewStatus}]),receipts)).toEqual([]);
  }
  expect(feed(rework([{...returned,contentVersion:3}]),receipts)[0].read).toBe(false);
});
