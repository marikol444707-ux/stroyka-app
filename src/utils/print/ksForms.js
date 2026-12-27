import {docEsc, normalizeDocDate} from '../documentFormatUtils';
import {companyOrganizationLine} from '../printDocumentShared';
import {formatRub} from '../formatMoney';
import {paymentKopecks} from '../paymentMoney';
import {actDate} from './actAmounts';
import {customerProjectRecord} from '../../features/customer-cabinet/projectSelection';
import {confirmedCustomerKs2, contractBasisKey, groupUnusedKs2ByContract} from '../../features/documents/ks2Volumes';

const text=value=>docEsc(String(value ?? '').trim() || '________');
const money=cents=>formatRub(cents/100);
const warn=message=>'<p role="alert">'+docEsc(message)+'</p>';
const tr=values=>'<tr>'+values.map(value=>'<td>'+text(value)+'</td>').join('')+'</tr>';
const okpo=value=>/^[0-9]{8}(?:[0-9]{2})?$/.test(String(value||'')) ? value : '';
const partyLine=party=>[companyOrganizationLine(party),party?.legalAddress,party?.phone].filter(Boolean).join(', ');

export function ksHeader(kind,project,context,settings,start,end,today,snapshot) {
  const basis=snapshot?.contractBasis || snapshot?.contract;
  const req=context.companyRequisites;
  const scoped=Number(req?.companyId)===Number(project.companyId ?? project.company_id);
  const executor=snapshot ? snapshot.executor : (scoped ? req : null);
  const customer=snapshot ? partyLine(snapshot.customer) : settings.customer || project.client || project.customerName;
  const contractor=partyLine(executor);
  const contract=snapshot ? basis?.number : settings.contract || project.contractNumber || project.contract_number;
  const contractDate=snapshot ? basis?.date : settings.contractDate || project.contractDate;
  const date=actDate(settings.date || today);
  const detailed=kind==='КС-2';
  const title=detailed?'Акт о приёмке выполненных работ':'Справка о стоимости выполненных работ и затрат';
  const receiver=settings.receiver || (!snapshot && project.customerRepresentative) || '';
  const missing=[settings.number,contract,contractDate,customer,contractor,settings.sender,receiver,start,end,date]
    .some(v=>!String(v||'').trim());
  const html='<h2>'+kind+' № '+text(settings.number)+' от '+text(date)+'</h2>'
    +'<p>Унифицированная форма № '+kind+' · ОКУД '+(detailed?'0322005':'0322001')+' · Постановление Госкомстата России от 11.11.1999 № 100</p>'
    +'<h3>'+title+'</h3><p><b>Черновик для заказчика. '
    +(missing?'В разделе «Бухгалтерия» откройте «Документы» и заполните реквизиты. ':'')+'Проверьте перед подписанием.</b></p>'
    +'<p>Инвестор — '+text(settings.investor)+' · ОКПО '+text(okpo(settings.investorOkpo))+'</p>'
    +'<p>Заказчик — '+text(customer)+' · ОКПО '+text(okpo(snapshot?.customer?.okpo || settings.customerOkpo))+'</p>'
    +'<p>Подрядчик — '+text(contractor)+' · ОКПО '+text(okpo(executor?.okpo))+'</p>'
    +'<p>Стройка — '+text(snapshot ? snapshot.project?.name : project.name)+' · Объект — '+text(snapshot ? snapshot.project?.name : project.name)
    +(!snapshot && project.address ? ', '+text(project.address) : '')+'</p>'
    +'<p>Договор — '+text(contract)+' от '+text(actDate(contractDate))+(basis?.version?' · версия '+text(basis.version):'')+'</p>'
    +'<p>Отчётный период с '+text(actDate(start))+' по '+text(actDate(end))+'</p>';
  const signatures='<p>Сдал — '+text(settings.sender)+' · подпись __________ · М.П.</p>'
    +'<p>Главный бухгалтер подрядчика — '+text(executor?.chiefAccountant)+' · подпись __________</p>'
    +'<p>Принял — '+text(receiver)+' · подпись __________ · М.П.</p>';
  return {html,signatures};
}

// Customer amounts are already agreed gross amounts. Never increase a signed act by VAT.
export function ksTotals(cents,vatRate) {
  const rate=String(vatRate ?? '');
  let vat='Ставка не указана',label='НДС за отчётный период',total='Всего за период';
  if(rate==='none') {
    vat='Без НДС';
    total='Всего без НДС';
  }
  else if(['0','5','7','10','20','22'].includes(rate)) {
    const denominator=100+Number(rate);
    const tax=Math.floor(cents/denominator)*Number(rate)+Math.round((cents%denominator)*Number(rate)/denominator);
    vat=money(tax);
    label+=' ('+rate+'%)';
    total='Всего за период с учётом НДС';
  }
  return '<table>'+tr(['Стоимость выполненных работ',money(cents)])+tr([label,vat])
    +tr([total,money(cents)])+'</table>';
}

export function ks3Table(label,totals) {
  return '<table><tr><th>№ п/п</th><th>Объект, этап, виды работ и затрат</th><th>Код</th>'
    +'<th>С начала работ, руб.</th><th>С начала года, руб.</th><th>За отчётный период, руб.</th></tr>'
    +tr([1,label,'',...totals.map(money)])+'</table>';
}

export function validKsScope(snapshot,project) {
  return Number(snapshot?.executor?.companyId)===Number(project.companyId ?? project.company_id)
    && Number(snapshot?.project?.id)===Number(project.id);
}

const ksDate=doc=>normalizeDocDate(doc.partySnapshot?.document?.date || doc.docDate);
function totalOf(docs) {
  let total=0;
  for(const doc of docs) {
    const cents=paymentKopecks(doc.amount);
    if(!cents || !Number.isSafeInteger(total+cents) ||
      cents!==paymentKopecks(doc.partySnapshot?.document?.amount)) return null;
    total+=cents;
  }
  return total;
}

// Every confirmed KS-2 contributes once to history, even after inclusion in a KS-3.
// Only unreserved KS-2 in the requested period form the present certificate.
export function confirmedKs3(project,context,settings,from,to,today) {
  const docs=(context.projectDocuments || []).filter(doc=>customerProjectRecord(doc,project));
  const history=confirmedCustomerKs2(docs,project);
  if(!history.length) return null;
  const groups=groupUnusedKs2ByContract(docs,project,settings.contract);
  let html='';
  for(const group of groups) {
    const key=contractBasisKey(group[0]);
    const records=history.filter(doc=>contractBasisKey(doc)===key);
    const snap=group[0].partySnapshot;
    const basis=snap.contractBasis;
    if(!basis?.version || !basis.documentId || new Set(records.map(doc=>Number(doc.id))).size!==records.length ||
      records.some(doc=>{
        const s=doc.partySnapshot, d=ksDate(doc);
        return !validKsScope(s,project) || Number(s.document?.id)!==Number(doc.id)
          || s.contractBasis?.documentId!==basis.documentId || s.contractBasis?.partySnapshotHash!==basis.partySnapshotHash
          || s.customer?.clientId!==snap.customer?.clientId
          || !/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0,10)!==d;
      })) return warn('Проверьте даты, стороны и версии договора подтверждённых КС-2.');
    const period=group.filter(doc=>(!from || ksDate(doc)>=from) && (!to || ksDate(doc)<=to));
    if(!period.length) continue;
    const dates=period.map(ksDate).sort();
    const start=from || dates[0], end=to || dates[dates.length-1];
    const through=records.filter(doc=>ksDate(doc)<=end);
    const totals=[through,through.filter(doc=>ksDate(doc).slice(0,4)===end.slice(0,4)),period].map(totalOf);
    if(totals.includes(null)) return warn('Проверьте суммы подтверждённых КС-2 перед формированием КС-3.');
    const form=ksHeader('КС-3',project,context,settings,start,end,today,snap);
    html+=form.html+'<p>Подтверждённые КС-2, ещё не включённые в КС-3</p><table><tr><th>КС-2</th><th>Сумма</th></tr>'
      +period.map(doc=>tr(['№ '+(doc.partySnapshot.document.number || doc.id)+' от '+actDate(ksDate(doc)),money(paymentKopecks(doc.amount))])).join('')
      +'</table>'+ks3Table(snap.project.name,totals)+ksTotals(totals[2],settings.vatRate)+form.signatures;
  }
  return html ? '<section class="signed-statement">'+html+'</section>'
    : warn('Нет свободных подтверждённых КС-2 за выбранный период и договор.');
}
