import { buildMaterialRequirementReportContent } from './materialDocumentUtils';
import { materialPlanProof } from './materialPlanProof';
import { createDocumentActions } from '../features/documents/documentActions';

const project={id:7,companyId:2,name:'Лицей'};
const customer={id:11,companyId:2,projectId:7,projectName:'Лицей',status:'Активная',smetaType:'Заказчик',sectionsLoaded:true,sections:[{name:'Работы',items:[]}]};
const materials={...customer,id:12,smetaType:'Материалы',sections:[{name:'Материалы',items:[{name:'Краска',quantity:5,unit:'кг'}]}]};
const context={mode:'company',selectedCompanyId:2,selectedCompany:{companyId:2,companyName:'ООО Кабинет'}};
const row={name:'Краска',unit:'кг',planQty:5,planSum:125,requested:0,inTransit:0,invoiceReceived:2,supplyReceived:0,movedNet:0,
  supplied:2,issued:0,used:0,masterBalance:0,stock:2,expectedStock:2,stockDiff:0,toBuy:3,shortage:3,
  planDetails:[],sections:[]};
function makeOptions(estimates=[materials],extra={}) {
  const activeEstimatesForProject=jest.fn((p,kind)=>estimates.filter(e=>e.companyId===p.companyId&&e.projectId===p.id
    && e.status==='Активная'&&!e.isTemplate&&e.smetaType===kind));
  return {projectName:project.name,projects:[project],activeEstimatesForProject,
    materialReconciliationRows:jest.fn(()=>[row]),estimateWorkNormRequirementRows:()=>[],
    materialNormControlSummaryForProject:()=>({overRows:[],withoutNormRows:[]}),
    printDocContext:{companyName:'Старый кеш',companyRequisites:{companyId:2,fullName:'ООО Точная'},
      materialRequirementEvidence:{companyContext:context,estimatesList:estimates}},...extra};
}

test('standalone Materials estimate is a legitimate active plan and prints known quantity',()=>{
  const options=makeOptions();
  const html=buildMaterialRequirementReportContent(options);
  expect(options.activeEstimatesForProject).toHaveBeenCalledWith(project,'Материалы');
  expect(html).toContain('ВЕДОМОСТЬ ПОТРЕБНОСТИ');
  expect(html).toContain('ООО Точная');
  expect(html).toContain('докупить 3');
  expect(html).not.toContain('Смета не загружена');
  expect(html).not.toContain('Старый кеш');
});

test('one customer and one Materials plan in the same package are allowed; duplicates within a kind are not',()=>{
  const opts=makeOptions([customer,materials]);
  expect(materialPlanProof(project,[customer,materials],opts.activeEstimatesForProject)).toMatchObject({ready:true,plans:[customer,materials]});
  const duplicate={...materials,id:13};
  const dupe=makeOptions([customer,materials,duplicate]);
  expect(buildMaterialRequirementReportContent(dupe)).toContain('конфликтующие активные сметы');
  expect(dupe.materialReconciliationRows).not.toHaveBeenCalled();
});

test.each([
  ['summary-only alongside fully loaded customer',[customer,{...materials,sectionsLoaded:false,sections:[]}]],
  ['missing section evidence',[{...materials,sectionsLoaded:undefined,sections:[]}]],
  ['no plan',[]],
  ['foreign company only',[{...materials,companyId:3}]],
])('%s never prints zero plan or false out-of-estimate statuses',(_name,estimates)=>{
  const opts=makeOptions(estimates);
  const html=buildMaterialRequirementReportContent(opts);
  expect(html).toContain('Ведомость потребности недоступна');
  expect(html).not.toContain('<table');
  expect(opts.materialReconciliationRows).not.toHaveBeenCalled();
});

test('selector omission of a loaded active materials package is blocked',()=>{
  const opts=makeOptions([customer,materials],{activeEstimatesForProject:jest.fn((_p,kind)=>kind==='Заказчик'?[customer]:[])});
  expect(buildMaterialRequirementReportContent(opts)).toContain('Не все активные сметы подтверждены');
  expect(opts.materialReconciliationRows).not.toHaveBeenCalled();
});

test('foreign cached profile cannot name the report; use exact current membership with explicit note',()=>{
  const opts=makeOptions();
  opts.printDocContext.companyRequisites={companyId:3,fullName:'Чужая организация'};
  const html=buildMaterialRequirementReportContent(opts);
  expect(html).toContain('ООО Кабинет (название из кабинета; реквизиты не загружены)');
  expect(html).not.toContain('Чужая организация');
  expect(html).not.toContain('Старый кеш');
});

test('a different active company or ambiguous object name blocks report before reading rows',()=>{
  const different=makeOptions();
  different.printDocContext.materialRequirementEvidence.companyContext={...context,selectedCompanyId:3,selectedCompany:{companyId:3,companyName:'Другой'}};
  expect(buildMaterialRequirementReportContent(different)).toContain('Не удалось подтвердить организацию');
  expect(different.materialReconciliationRows).not.toHaveBeenCalled();
  const ambiguous=makeOptions([materials],{projects:[project,{...project,id:8,companyId:3}]});
  expect(buildMaterialRequirementReportContent(ambiguous)).toContain('однозначный объект');
  expect(ambiguous.materialReconciliationRows).not.toHaveBeenCalled();
});

test('missing rows are not presented as confirmed zero stock',()=>{
  const opts=makeOptions([materials],{materialReconciliationRows:()=>[]});
  const html=buildMaterialRequirementReportContent(opts);
  expect(html).toContain('нулевой остаток не подтверждён');
  expect(html).not.toContain('<table');
});

test('document action supplies complete raw plan and selected-company evidence to the real print builder',()=>{
  const opts=makeOptions([customer,materials]);
  const actions=createDocumentActions({projects:opts.projects,estimatesList:[customer,materials],
    companyContext:context,companyRequisites:opts.printDocContext.companyRequisites,
    activeEstimatesForProject:opts.activeEstimatesForProject,materialReconciliationRows:opts.materialReconciliationRows,
    estimateWorkNormRequirementRows:opts.estimateWorkNormRequirementRows,
    materialNormControlSummaryForProject:opts.materialNormControlSummaryForProject});
  expect(actions.buildMaterialRequirementContent(project.name)).toContain('докупить 3');
});
