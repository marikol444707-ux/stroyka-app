import { buildMaterialRequirementReportContent } from './materialDocumentUtils';
import { materialPlanProof } from './materialPlanProof';
import { createDocumentActions } from '../features/documents/documentActions';
import { createMaterialRuntime } from '../features/material-control/materialRuntime';

const project={id:7,companyId:2,name:'Лицей'};
const customer={id:11,companyId:2,projectId:7,projectName:'Лицей',status:'Активная',smetaType:'Заказчик',sectionsLoaded:true,sections:[{name:'Работы',items:[]}]};
const materials={...customer,id:12,smetaType:'Материалы',sections:[{name:'Материалы',items:[{name:'Краска',quantity:5,unit:'кг'}]}]};
const context={mode:'company',selectedCompanyId:2,selectedCompany:{companyId:2,companyName:'ООО Кабинет'}};
const row={name:'Краска',unit:'кг',planQty:5,planSum:125,requested:0,inTransit:0,invoiceReceived:2,supplyReceived:0,movedNet:0,
  supplied:2,issued:0,used:0,masterBalance:0,stock:2,expectedStock:2,stockDiff:0,toBuy:3,shortage:3,
  planDetails:[],sections:[]};
function makeOptions(estimates=[materials],extra={}) {
  const activeEstimatesForProject=jest.fn((p,kind)=>estimates.filter(e=>e.companyId===p.companyId&&e.projectId===(p.projectId ?? p.id)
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

// The source selector deliberately retains package rows for stock operations.
// A project-level requirement report must combine exact compatible identities.
function reportTableRows(options) {
  const doc = new DOMParser().parseFromString(buildMaterialRequirementReportContent(options), 'text/html');
  return [...doc.querySelector('table').rows].slice(1,-1).map(tr => [...tr.cells].map(td => td.textContent));
}

test('project requirement includes exact material receipts and moves across packages once', () => {
  const planned = {...row, materialKey:'краска', workPackage:'Пакет А', planQty:10, planSum:250,
    invoiceReceived:0, supplied:0, stock:0, expectedStock:0, toBuy:10, shortage:10,
    planDetails:[{packageName:'Пакет А', qty:10, unit:'кг', materialName:'Краска'}], sections:['Пакет А / Стены']};
  const physical = {...row, materialKey:'краска', workPackage:'Пакет Б', planQty:0, planSum:0,
    invoiceReceived:0, supplyReceived:2, movedNet:3, supplied:5, issued:1, used:1, stock:4, expectedStock:4,
    toBuy:0, shortage:0, isOutsideEstimate:true, coveredWithPipeline:5};
  const input = [planned,physical];
  const snapshot = JSON.stringify(input);
  const opts = makeOptions([materials], {materialReconciliationRows: () => input});
  const [line,...rest] = reportTableRows(opts);
  expect(rest).toHaveLength(0);
  expect(line[1]).toContain('Краска');
  expect(line.slice(5,6)).toEqual(['10']);
  expect(line.slice(10,21)).toEqual(['0','2','3','5','1','1','0','4','4','0','5']);
  expect(line[21]).toBe('докупить 5');
  expect(buildMaterialRequirementReportContent(opts)).toContain('Пакет А');
  expect(JSON.stringify(input)).toBe(snapshot);
});

test('different specifications or incompatible units never cover each other in the project report', () => {
  const opts = makeOptions([materials], {materialReconciliationRows: () => [
    {...row,materialKey:'краска',workPackage:'Пакет А'},
    {...row,materialKey:'краска',unit:'л',workPackage:'Пакет Б'},
    {...row,name:'Краска огнестойкая',materialKey:'краска огнестойкая',workPackage:'Пакет Б'},
  ]});
  expect(reportTableRows(opts)).toHaveLength(3);
});

test('an unresolved package review blocks consolidated purchase advice', () => {
  const opts = makeOptions([materials], {materialReconciliationRows: () => [
    {...row,materialKey:'краска',workPackage:'Пакет А'},
    {...row,materialKey:'краска',workPackage:'Пакет Б',reviewRequired:true,reviewReasons:['Сверьте объём заявки']},
  ]});
  const [line,...rest] = reportTableRows(opts);
  expect(rest).toHaveLength(0);
  expect(line[20]).toBe('0');
  expect(line[21]).toContain('Сверьте объём заявки');
});


test('real material selector to printed project report: main receipt, transfer to other package, foreign movement excluded', () => {
  const estimate = {...materials,workPackage:'Пакет А',sections:[{name:'Материалы',items:[
    {itemType:'material',name:'Лист гипсовый',quantity:10,unit:'лист',priceMaterial:100},
  ]}]};
  const options = makeOptions([estimate]);
  const movement = {id:20,companyId:2,fromLocation:'Основной склад',toLocation:project.name,
    toProjectId:project.id,materialName:'Лист гипсовый',unit:'лист',quantity:2,workPackage:'Пакет Б',total:200};
  const app = createMaterialRuntime({
    companyContext:context,projects:[project], user:{role:'бухгалтер'}, materialAliasesError:'',
    materialAliases:[],activeEstimatesForProject:options.activeEstimatesForProject,
    estimateWorkNormRequirementRows:()=>[],parseSupplyItems:req=>req.items || [],
    supplyRequests:[],materialTransfers:[],history:[],workJournal:[],materialInspections:[],invoices:[],
    supplyDeliveries:[{id:11,companyId:2,project:project.name,workPackage:'Пакет Б',
      materialName:'Лист гипсовый',unit:'лист',status:'Принято',receivedQuantity:2,pricePerUnit:100,
      deliveryWarehouseTarget:'main'}],
    supplyHistory:[{id:12,companyId:2,project:project.name,workPackage:'Пакет Б',
      materialName:'Лист гипсовый',unit:'лист',status:'Принято',quantity:2,totalPrice:200}],
    materials:[{id:61,companyId:2,project:project.name,projectId:project.id,name:'Лист гипсовый',
      unit:'лист',quantity:2,workPackage:'Пакет Б'}],warehouseMain:[],
    warehouseMovements:[movement,{...movement,id:21,companyId:3,quantity:100},{...movement,id:22,toProjectId:9,quantity:100}],
  });
  const raw = app.materialReconciliationRows(project);
  expect(raw).toHaveLength(2); // operational package split remains intentional
  expect(raw.find(r=>r.workPackage==='Пакет А')).toMatchObject({planQty:10,supplied:0});
  expect(raw.find(r=>r.workPackage==='Пакет Б')).toMatchObject({planQty:0,supplyReceived:0,movedNet:2,supplied:2,stockDiff:0});
  const [line,...rest] = reportTableRows({...options,materialReconciliationRows:app.materialReconciliationRows});
  expect(rest).toHaveLength(0);
  expect(line[5]).toBe('10');
  expect(line.slice(10,14)).toEqual(['0','0','2','2']);
  expect(line.slice(17,21)).toEqual(['2','2','0','8']);
  expect(line[21]).toBe('докупить 8');
});
