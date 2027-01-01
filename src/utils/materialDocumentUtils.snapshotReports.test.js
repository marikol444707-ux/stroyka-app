import { createAppPrintBuilders, createPrintDocContext } from './appPrintBuilders';
import { buildM8Rows, buildM29Rows, buildM8ReportContent } from './materialDocumentUtils';

const project = {id: 17, name: 'Лицей'};
const frozen = (overrides = {}) => ({
  projectName: 'Старое название',
  projectId: 17,
  transferDate: '2026-10-02',
  signed: true,
  issuePartySnapshot: {
    project: {id: 17, name: 'Лицей'},
    intendedReceiver: {name: 'Мастер'},
    material: {name: 'Краска', quantity: '5', unit: 'кг'},
  },
  receiptPartySnapshot: {receiver: {name: 'Мастер'}},
  ...overrides,
});

test('M-8 uses exact project id, frozen material and separates pending receipt', () => {
  const rows = buildM8Rows({
    project,
    periodFrom: '2026-10-01',
    periodTo: '2026-10-31',
    materialTransfers: [
      frozen(),
      frozen({signed: false, issuePartySnapshot: {...frozen().issuePartySnapshot, material: {name:'Краска',quantity:'2',unit:'кг'}}}),
      frozen({status:'Аннулирована',issuePartySnapshot: {...frozen().issuePartySnapshot, material: {name:'Краска',quantity:'100',unit:'кг'}}}),
      frozen({projectId: 99, issuePartySnapshot: {...frozen().issuePartySnapshot, project:{id:99,name:'Лицей'}}}),
    ],
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({name:'Краска',issued:7,accepted:5,pending:2,historical:0});
});

test('M-29 separates warehouse issue, master receipt and actual journal use', () => {
  const rows = buildM29Rows({
    project,
    periodFrom: '2026-10-01',
    periodTo: '2026-10-31',
    materialTransfers: [frozen(), frozen({signed:false}), frozen({status:'Аннулирована',issuePartySnapshot: {...frozen().issuePartySnapshot, material: {name:'Краска',quantity:'100',unit:'кг'}}})],
    workJournal: [
      {project:'Другое имя',projectId:17,date:'2026-10-02',status:'Принято',materialsUsed:[{name:'Краска',quantity:3,unit:'кг'}]},
      {project:'Другое имя',projectId:17,date:'2026-10-02',status:'Аннулировано',materialsUsed:[{name:'Краска',quantity:100,unit:'кг'}]},
    ],
  });
  expect(rows[0]).toMatchObject({name:'Краска',issued:10,accepted:5,pending:5,fact:3});
});

test('M-29 merges legacy sheet abbreviations without changing stored quantities', () => {
  const sheet = name => frozen({
    issuePartySnapshot: {
      ...frozen().issuePartySnapshot,
      material: {name, quantity:'2', unit:'л'},
    },
  });
  const rows = buildM29Rows({
    project,
    periodFrom: '2026-10-01',
    periodTo: '2026-10-31',
    materialTransfers: [
      sheet('ГКЛ лист 12,5 мм'),
      frozen({
        issuePartySnapshot: {
          ...frozen().issuePartySnapshot,
          material: {name:'ГКЛ лист 12,5 мм', quantity:'3', unit:'лист'},
        },
      }),
    ],
    workJournal: [{
      projectId:17,
      companyId:1,
      project:'Лицей',
      date:'2026-10-02',
      status:'Подтверждено',
      materialsUsed:[
        {name:'ГКЛ лист 12,5 мм', quantity:4, unit:'л'},
        {name:'Грунтовка для плитки', quantity:1, unit:'л'},
      ],
    }],
  });
  expect(rows).toHaveLength(2);
  expect(rows.find(row=>row.name==='ГКЛ лист 12,5 мм')).toMatchObject({unit:'лист', issued:5, fact:4});
  expect(rows.find(row=>row.name==='Грунтовка для плитки')).toMatchObject({unit:'л', fact:1});
});

test('legacy rows without project id are excluded when a project name is ambiguous', () => {
  const rows = buildM8Rows({
    project,
    legacyNameMatchAllowed: false,
    periodFrom: '2026-10-01',
    periodTo: '2026-10-31',
    materialTransfers: [{projectName:'Лицей',transferDate:'2026-10-02',materialName:'Старый материал',quantity:9}],
  });
  expect(rows).toEqual([]);
});

test('M-8 keeps different material units separate and prints only rows of the selected company', () => {
  const snapshot = frozen().issuePartySnapshot;
  const scoped = {id:17,name:'Лицей',companyId:3};
  const move = (id, unit, quantity, changes = {}) => frozen({
    id, companyId:3, transferDate:'2026-09-10',
    issuePartySnapshot:{...snapshot, company:{companyId:3},
      document:{transferId:id,date:'2026-10-04',fromLocation:'Основной склад'},
      material:{name:'Краска',unit,quantity}},
    ...changes,
  });
  const result = buildM8Rows({project:scoped,periodFrom:'2026-10-01',periodTo:'2026-10-31',
    materialTransfers:[
      move(1,'кг',5),move(2,'л',3),move(3,'кг',2,{signed:false}),
      move(4,'кг',99,{companyId:4}),
      move(5,'кг',98,{projectId:18}),
      move(6,'л',null),move(7,'кг',100,{status:'Аннулирована'}),
      {id:8,companyId:3,projectName:'Лицей',transferDate:'2026-10-05',materialName:'Краска',unit:'кг',quantity:1},
    ]});
  expect(result).toHaveLength(2);
  expect(result.find(row=>row.unit==='кг')).toMatchObject({issued:8,accepted:5,pending:3,hasPlan:false});
  expect(result.find(row=>row.unit==='кг').operations.map(row=>row.id)).toEqual([1,3,8]);
  expect(result.find(row=>row.unit==='кг').operations[0]).toMatchObject({date:'2026-10-04',warehouse:'Основной склад'});
  expect(result.find(row=>row.unit==='л')).toMatchObject({issued:3,incomplete:true});
});

test('M-8 report resolves one project and does not print unrelated requisites', () => {
  const project = {id:17,name:'Лицей',companyId:3};
  const other = {id:18,name:'Лицей',companyId:4};
  const data = {projects:[project,other],printDocContext:{companyName:'Чужое имя',
    companyRequisites:{companyId:4,fullName:'Чужая организация',okpo:'12345678'}}};
  expect(buildM8ReportContent({...data,project:'Лицей'})).toContain('Выберите объект и компанию');
  const html = buildM8ReportContent({...data,project});
  expect(html).toContain('0315005');
  expect(html).not.toMatch(/Чужое имя|Чужая организация|12345678/);
});

test('M-8 includes smeta as reference only for the exact company and object', () => {
  const project = {id:17,name:'Лицей',companyId:3};
  const estimate = (companyId, projectId, quantity) => ({companyId,projectId,projectName:'Лицей',
    sections:[{name:'Материалы',items:[{name:'Краска',type:'material',unit:'кг',quantity}]}]});
  const rows = buildM8Rows({project,activeEstimates:[estimate(3,17,20),estimate(4,17,90),estimate(3,18,80)]});
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({name:'Краска',unit:'кг',limit:20,hasPlan:true,issued:0});
});

test('М-8 empty and plan-only cards distinguish movement from executor issue',()=>{
  const selected={id:17,name:'Лицей',companyId:3};
  const data={project:selected,projects:[selected],periodFrom:'2026-10-01',periodTo:'2026-10-31',
    printDocContext:{companyRequisites:{companyId:3,fullName:'ООО Учебное',okpo:'12345678'}}};
  expect(buildM8ReportContent(data)).toContain('Нет зарегистрированных выдач исполнителям');
  const html=buildM8ReportContent({...data,activeEstimatesForProject:()=>[{companyId:3,projectId:17,
    sections:[{name:'Материалы',items:[{name:'Краска',type:'material',unit:'кг',quantity:20}]}]}]});
  expect(html).toContain('ООО Учебное');
  expect(html).toContain('Краска');
  expect(html).toContain('Сметные сведения приведены только для справки');
  expect(html).toContain('М-11');
});

test('cold М-8 uses fetched transfers/profile rather than old app cache and filters object and period',()=>{
  const selected={id:17,name:'Лицей',companyId:3};
  const move=(id,projectId,date,name)=>({id,companyId:3,projectId,projectName:'Старое название',
    materialName:name,unit:'кг',quantity:2,transferDate:date,toPerson:'Мастер'});
  const cached=move(1,17,'2026-10-01','Старый кэш');
  const profile={companyId:3,fullName:'ООО Учебное',okpo:'12345678'};
  const builders=createAppPrintBuilders({projects:[selected],materialTransfers:[cached],
    activeEstimatesForProject:()=>[],printDocContext:createPrintDocContext({companyRequisites:{companyId:4,fullName:'Чужой кэш'}})});
  const html=builders.buildM8Content(selected,'','2026-10-01','2026-10-31',
    [move(2,17,'2026-10-02','Краска'),move(3,18,'2026-10-02','Другой объект'),move(4,17,'2026-11-02','Другой месяц')],profile);
  expect(html).toContain('ООО Учебное');
  expect(html).toContain('Краска');
  expect(html).not.toMatch(/Старый кэш|Чужой кэш|Другой объект|Другой месяц/);
});
