import { projectDocumentReviewLinks } from './projectDocumentReviewLinks';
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
