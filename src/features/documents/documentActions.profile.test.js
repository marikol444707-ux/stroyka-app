import {createDocumentActions} from './documentActions';
import {qualityJournalScopeKey} from '../../utils/qualityJournalScope';
import {getQualityJournalRevision} from '../../utils/qualityJournalEvents';

test('all eight DOC-04 draft builders use a freshly scoped profile, not the cached settings profile',()=>{
  const project={id:11,companyId:2,name:'Школа'};
  const act={id:13,projectId:11,companyId:2,projectName:'Школа'};
  const user={id:1};
  const member={companyId:2,role:'директор'};
  const companyContext={mode:'company',selectedCompanyId:2,selectedCompany:member,companies:[member]};
  const ready={scopeKey:qualityJournalScopeKey(companyContext,user),status:'ready',complete:true,revision:getQualityJournalRevision()};
  const fresh={companyId:2,fullName:'ООО Правильное',inn:'1234567890',okpo:'12345678'};
  const actions=createDocumentActions({projects:[project],user,companyContext,
    companyName:'НЕВЕРНОЕ НАЗВАНИЕ',companyRequisites:{companyId:3,fullName:'ЧУЖАЯ КОМПАНИЯ'},
    qualityJournalLoadState:{inspections:ready,cables:ready},workJournal:[],hiddenActs:[],
    tbJournal:[],materialInspections:[],cableJournal:[],prescriptionsList:[],users:[],weatherLog:[]});
  const docs=[actions.buildJPRContent(project,fresh),actions.buildAOSKContent(project,fresh),
    actions.buildHiddenActContent(act,fresh),actions.buildExecPackageContent(project,fresh),
    actions.buildTBContent(act,fresh),actions.buildWorkJournalContent([],project,'2026-12-01','2026-12-31',fresh),
    actions.buildKS11Content(project,fresh),actions.buildKS14Content(project,fresh)];
  for(const html of docs) {
    expect(html).toContain('ООО Правильное');
    expect(html).not.toContain('ЧУЖАЯ КОМПАНИЯ');
    expect(html).not.toContain('НЕВЕРНОЕ НАЗВАНИЕ');
  }
  expect(docs[6]).toContain('12345678');
  expect(docs[7]).toContain('12345678');
});

test('individual work journal print resolves the complete project by both IDs; name and stale identity cannot select another object',()=>{
  const project={id:11,companyId:2,name:'Школа',client:'Настоящий заказчик'};
  const sameName={id:11,companyId:3,name:'Школа',client:'Чужой заказчик'};
  const sameCompany={id:12,companyId:2,name:'Школа',client:'Другой объект'};
  const profile={companyId:2,fullName:'ООО Подрядчик',inn:'1234567890'};
  const member={companyId:2,role:'директор'};
  const ctx={mode:'company',selectedCompanyId:2,selectedCompany:member,companies:[member]};
  const action=projects=>createDocumentActions({projects,companyContext:ctx,user:{id:1}}).buildWorkJournalContent;
  const build=action([sameName,sameCompany,project]);
  const journal={id:18,companyId:2,projectId:11,project:'Старое название',date:'2026-12-01',status:'Подтверждено',description:'Работы',quantity:1,unit:'шт'};
  const print=identity=>build([journal],identity,journal.date,journal.date,profile);
  const html=print({id:11,companyId:2});
  expect(html).toContain('<span>Заказчик:</span><b>Настоящий заказчик</b>');
  expect(html).toContain('Школа');
  expect(html).not.toContain('Чужой заказчик');
  expect(html).not.toContain('Другой объект');
  expect(print({project_id:'11',company_id:'2'})).toContain('Настоящий заказчик');
  for(const identity of [{id:11,companyId:3},{id:11,companyId:2,project_id:12},{id:11,companyId:2,company_id:3},
    {name:'Школа'},{id:99,companyId:2}]) expect(()=>print(identity)).toThrow();
  expect(()=>action([project,{...project}])([journal],project,journal.date,journal.date,profile)).toThrow();
});


test('passport builder uses the selected company label before settings, never another profile',()=>{
  const project={id:11,companyId:2,name:'Школа',client:'Заказчик',status:'В работе',budget:150};
  const member={companyId:2,companyName:'ООО Кабинет & Строй',role:'директор'};
  const companyContext={mode:'company',selectedCompanyId:2,selectedCompany:member,companies:[member]};
  const actions=createDocumentActions({projects:[project],companyContext,estimatesList:[],
    expByCategory:()=>({}),isFinanceRole:()=>true,
    companyName:'Старое название',companyRequisites:{companyId:3,fullName:'Чужая организация'}});
  const html=actions.buildPassportContent(project);
  expect(html).toContain('ООО Кабинет &amp; Строй (название из кабинета; реквизиты не загружены)');
  expect(html).not.toContain('Чужая организация');
  expect(html).not.toContain('Старое название');
  expect(html).toContain('<th>Бюджет</th>');
});
