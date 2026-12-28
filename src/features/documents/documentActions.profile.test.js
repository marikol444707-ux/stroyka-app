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
