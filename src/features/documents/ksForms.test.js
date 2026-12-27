import * as XLSX from 'xlsx';
import {signedStatement} from '../../utils/print/signedStatements';
import {statementPdf,statementWorkbook} from '../../utils/print/statementExport';
import {sanitizeDocumentHtml} from '../../utils/safeHtml';
import {ksTotals} from '../../utils/print/ksForms';

const project={id:17,companyId:3,name:'Объект',client:'Текущий заказчик'};
const owner={projectId:17,companyId:3};
const profile={companyId:3,fullName:'ООО Подрядчик',okpo:'00123456',chiefAccountant:'Орлова О.'};
const basis={documentId:40,number:'15',date:'2025-01-03',version:2,partySnapshotHash:'contract-2'};
const parties={project:{id:17,name:'Корпус'},executor:{...profile},customer:{clientId:11,fullName:'Заказчик из договора'}};
const ks2=(id,date,amount)=>({...owner,id,side:'customer',docType:'Акт КС-2',signStatus:'Подписан',
  partySnapshotHash:'hash-'+id,basisContractDocumentId:40,amount,
  partySnapshot:{...parties,bothSignaturesVerified:true,frozenBy:{role:'директор'},contractBasis:basis,
    document:{id,date,number:'К-'+id,amount}}});
const old=ks2(1,'2025-12-10',1000);
const jan=ks2(2,'2026-01-02',200);
const feb=ks2(3,'2026-02-11',122);
const certificate={...owner,id:9,side:'customer',docType:'Акт КС-3',amount:1200,
  partySnapshot:{includedKs2:[{documentId:1},{documentId:2}]}};
const settings={from:'2026-02-01',to:'2026-02-28',number:'9',contract:'15',vatRate:'22'};
const make=(docs,extra={})=>signedStatement('КС-3',project,{basis:'customer',projectDocuments:docs,
  companyRequisites:{...profile,chiefAccountant:'Новый бухгалтер',okpo:'99999999'}},{...settings,...extra});
const rows=html=>Array.from(new DOMParser().parseFromString(html,'text/html').querySelectorAll('tr'),
  tr=>Array.from(tr.cells,cell=>cell.textContent));

test('КС-3 · предыдущий год, уже включённые акты и свободные акты отчётного месяца',()=>{
  const other=ks2(5,'2026-02-02',600);
  other.partySnapshot.contractBasis={...basis,version:1,number:'14'};
  const html=sanitizeDocumentHtml(make([old,jan,feb,certificate,other,ks2(6,'2026-03-01',800),
    {...ks2(7,'2026-02-02',700),companyId:5},{...ks2(8,'2026-02-02',900),projectId:18},
    {...ks2(10,'2026-02-02',500),signStatus:'На подписи'}]));
  expect(html).toContain('0322001');
  expect(html).toContain('00123456');
  expect(html).toContain('Орлова О.');
  expect(html).toContain('Заказчик из договора');
  expect(html).not.toMatch(/Новый бухгалтер|99999999|Текущий заказчик|К-1 |К-2 |К-5 |К-6 |К-7 |К-8 /);
  expect(rows(html)).toContainEqual(['1','Корпус','________','1 322,00 ₽','322,00 ₽','122,00 ₽']);
  expect(rows(html)).toContainEqual(['НДС за отчётный период (22%)','22,00 ₽']);
  const table=statementPdf(html).content.find(b=>b.table?.widths.length===6).table;
  expect(table.body[1].slice(3).map(c=>c.text)).toEqual(['1 322,00 ₽','322,00 ₽','122,00 ₽']);
  const sheet=statementWorkbook(XLSX,html).Sheets['Документ'];
  expect(XLSX.utils.sheet_to_json(sheet,{header:1}).some(row=>row[3]===1322 && row[4]===322 && row[5]===122)).toBe(true);
});

test('КС-3 · повторная выдача, дубль, неверная дата, подмена суммы и чужой снимок блокируются',()=>{
  for(const docs of [[jan,certificate],[feb,feb],[ks2(3,'2026-02-30',100)],[{...feb,amount:900}],
    [{...feb,partySnapshot:{...feb.partySnapshot,executor:{companyId:4}}}]]) {
    expect(make(docs)).toContain('role="alert"');
  }
  expect(make([feb],{contract:'99'})).toContain('role="alert"');
});

test('КС-3 · старый договор без новых реквизитов не дополняется текущим профилем',()=>{
  const doc=ks2(3,'2026-02-11',122);
  doc.partySnapshot.executor={companyId:3,fullName:'Прежний исполнитель'};
  const html=make([doc]);
  expect(html).toContain('Прежний исполнитель');
  expect(html).not.toMatch(/Новый бухгалтер|99999999/);
});

test('КС-2 · восемь граф, текстовые коды, числовые суммы, безопасная печать',()=>{
  const context={basis:'customer',companyRequisites:profile,projects:[project],
    interimActs:[{...owner,id:1,status:'Подписан',periodStart:settings.from,periodEnd:settings.to,workJournalIds:[22]}],
    workJournal:[{...owner,id:22,status:'Подтверждено',estimateItemKey:'w',estimateId:8,quantity:2,unit:'м2'}],
    customerEstimates:[{...owner,id:8,sectionsLoaded:true,sections:[{name:'Работы',items:[
      {id:'w',name:'Отделка <стены>',rowNumber:'007',sourceCode:'ГЭСН15-01-001-01',unit:'м2',quantity:2,priceWork:61}]}]}]};
  const html=sanitizeDocumentHtml(signedStatement('КС-2',project,context,settings));
  expect(html).toContain('0322005');
  expect(html).toContain('Орлова О.');
  expect(html).toContain('М.П.');
  expect(rows(html)).toContainEqual(['1','007','Отделка <стены>','ГЭСН15-01-001-01','м2','2','61,00 ₽','122,00 ₽']);
  const pdf=statementPdf(html);
  expect(pdf.pageOrientation).toBe('landscape');
  expect(pdf.content.find(b=>b.table).table.widths).toHaveLength(8);
  const bytes=XLSX.write(statementWorkbook(XLSX,html),{type:'array',bookType:'xlsx'});
  const sheet=XLSX.read(bytes,{type:'array'}).Sheets['Документ'];
  expect(XLSX.utils.sheet_to_json(sheet,{header:1})).toContainEqual(['1','007','Отделка <стены>','ГЭСН15-01-001-01','м2',2,61,122]);
  expect(XLSX.utils.sheet_to_json(sheet,{header:1}).find(row=>row[0]==='Всего за период с учётом НДС')[7]).toBe(122);
  context.projectDocuments=[{...owner,id:4,side:'customer',docType:'Акт КС-2',signStatus:'На подписи',
    ks2Volumes:[{journalId:22,quantity:1}]}];
  const preview=signedStatement('КС-3',project,context,settings);
  expect(preview).toContain('Предварительный расчёт');
  expect(rows(preview)).toContainEqual(['1','Объект','________','122,00 ₽','122,00 ₽','61,00 ₽']);
  context.companyRequisites={...profile,companyId:5};
  expect(signedStatement('КС-2',project,context,settings)).not.toMatch(/Орлова|00123456|ООО Подрядчик/);
});

test('пустая ставка не означает нулевую, выделенный налог не добавляется к цене повторно',()=>{
  expect(ksTotals(12200,'')).toContain('Ставка не указана');
  expect(ksTotals(12200,'')).not.toContain('с учётом НДС');
  expect(ksTotals(12200,'none')).toContain('Без НДС');
  expect(ksTotals(12000,'20')).toContain('20,00 ₽');
  expect(ksTotals(12200,'22')).not.toContain('144,00 ₽');
});
