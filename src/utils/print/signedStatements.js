import {confirmedKs3} from './ksForms';
import {customerStatement} from './customerStatement';
import {isSettlementAct} from '../actSettlement';
import {signedAct} from '../signedPiecework';
import {journalRowMatchesProject} from '../../features/work-journal/journalProjectMatch';
import {docEsc, normalizeDocDate} from '../documentFormatUtils';
import {companyOrganizationLine} from '../printDocumentShared';
import {formatRub} from '../formatMoney';
import {paymentKopecks} from '../paymentMoney';
import {actDate, actQuantity, actUnit, lineCents} from './actAmounts';

const company = row => Number(row.companyId ?? row.company_id);
const day = value => {
  const iso = normalizeDocDate(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : '';
};
export const statementToday = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date());
const amount = value => formatRub(value/100);
const error = message => '<p role="alert">'+docEsc(message)+'</p>';

// The two registers assign numbers independently.
const reference = act => (act.sourceType==='brigade_contract'?'Акт бригады № ':'Акт № ')+Number(act.id);

function workIds(act) {
  let ids = act.workJournalIds ?? act.work_journal_ids;
  if (typeof ids === 'string') {
    try { ids = JSON.parse(ids); } catch { return []; }
  }
  if (!Array.isArray(ids) || ids.some(id=>!Number.isSafeInteger(Number(id)) || Number(id)<=0)) return [];
  return ids.map(Number);
}

// Only the signed amount is authoritative. Explain it with the linked work
// entries if they reconcile exactly. Never silently bill a residual or a draft.
function actBreakdown(act, journal, total) {
  const ids = workIds(act);
  const lines = [];
  for (const id of ids) {
    const work=journal.get(id);
    if (!work || work.status!=='Подтверждено') return null;
    const sum=paymentKopecks(work.executionTotal ?? work.execution_total);
    const price=paymentKopecks(work.executionPricePerUnit ?? work.execution_price_per_unit);
    const qty=Number(work.quantity);
    if (sum===null || price===null || !(qty>0) || lineCents(qty,price/100)!==sum) return null;
    lines.push({id:reference(act),name:work.description || 'Работы по акту',unit:actUnit(work.unit),qty,price,sum,
      outside:Boolean(work.unexpectedWorkId || work.unexpected_work_id)});
  }
  if (new Set(ids).size!==ids.length || !lines.length || lines.reduce((n,line)=>n+line.sum,0)!==total) return null;
  return lines;
}

export function signedStatement(kind, project, context, settings={}) {
  const {projects,interimActs,workJournal,companyRequisites:req,companyName} = context;
  const owner=company(project);
  if (!(owner>0) || !(Number(project.id)>0)) return error('Для формирования выберите объект и компанию.');
  const from=day(settings.from), to=day(settings.to);
  if ((from && to && from>to) || (settings.from && !from) || (settings.to && !to)) {
    return error('Проверьте границы отчётного периода.');
  }
  if (kind==='КС-3' && context.basis==='customer') {
    const certificate=confirmedKs3(project,context,settings,from,to,statementToday());
    if(certificate) return certificate;
  }
  const belongs = row=>company(row)===owner && journalRowMatchesProject(row,project,projects);
  const allActs=(interimActs || []).filter(a=>isSettlementAct(a) && signedAct(a) && belongs(a));
  const acts=allActs.filter(a=>{
    const start=day(a.periodStart ?? a.period_start), end=day(a.periodEnd ?? a.period_end);
    return (!from || (start && start>=from)) && (!to || (end && end<=to));
  }).sort((a,b)=>a.id-b.id);
  if (!acts.length) return error('Нет подписанных актов, полностью входящих в выбранный период.');
  const start=from || acts.map(a=>day(a.periodStart ?? a.period_start)).filter(Boolean).sort()[0];
  const end=to || acts.map(a=>day(a.periodEnd ?? a.period_end)).filter(Boolean).sort().pop();
  if (context.basis==='customer') {
    if (new Set(allActs.map(reference)).size!==allActs.length || allActs.some(a=>{
      const first=day(a.periodStart ?? a.period_start), last=day(a.periodEnd ?? a.period_end);
      return !Number.isSafeInteger(Number(a.id)) || Number(a.id)<=0 || !first || !last || first>last;
    })) return error('Проверьте номера и периоды подписанных актов.');
    return customerStatement(kind,project,context,settings,{acts,allActs,start,end,workIds,today:statementToday()});
  }
  const journal=new Map((workJournal || []).filter(belongs).map(w=>[Number(w.id),w]));
  const sections=[[],[],[]];
  const seen=new Set(), includedWork=new Set();
  let total=0;
  for (const act of acts) {
    const id=Number(act.id);
    const ref=reference(act);
    if (!Number.isSafeInteger(id) || id<=0 || seen.has(ref)) return error('Проверьте номера и дубли актов.');
    seen.add(ref);
    for(const workId of workIds(act)) {
      if(includedWork.has(workId)) return error('Работа № '+workId+' повторяется в актах. Проверьте документы.');
      includedWork.add(workId);
    }
    const sum=paymentKopecks(act.totalAmount ?? act.total_amount);
    if (sum===null || !Number.isSafeInteger(total+sum)) return error('Не удалось подтвердить сумму акта № '+id+'.');
    total+=sum;
    const lines=actBreakdown(act,journal,sum);
    if (lines) lines.forEach(line=>sections[line.outside?1:0].push(line));
    else sections[2].push({id:ref,sum});
  }
  const number=String(settings.number || '').trim();
  const contract=settings.contract || project.contractNumber || project.contract_number;
  const contractor=companyOrganizationLine(req,companyName);
  const sender=settings.sender;
  const receiver=settings.receiver;
  const date=actDate(settings.date || statementToday());
  const missing = [number,contract,contractor,sender,receiver,start,end,date].some(v=>!String(v||'').trim());
  const title=kind==='КС-2'?'Детализация по актам исполнителей':'Итоги по актам исполнителей';
  const text=v=>docEsc(v || 'не указано');
  let html='<section class="signed-statement"><h2>Внутренний расчёт № '+text(number)+' от '+text(date)+'</h2><h3>'+title+'</h3>';
  if (missing || sections[2].length) {
    html+='<p><b>Черновик. '+(missing?'В разделе «Бухгалтерия» откройте «Документы» и заполните реквизиты. ':'')
      +(sections[2].length?'Сверьте детализацию актов.':'')+'</b></p>';
  }
  html+='<p>Объект — '+text(project.name)+' · Договор — '+text(contract)+'</p>'
    +'<p>Период с '+text(actDate(start))+' по '+text(actDate(end))+'</p>'
    +'<p>Компания — '+text(contractor)+'</p><p>Расценки исполнителей. Для внутренней сверки.</p>'
    +'<p>Основание — '+[...seen].join(', ')+'.</p>';
  const names=['Раздел 1. Работы по смете','Раздел 2. Работы вне сметы','Акты без сверенной детализации'];
  sections.forEach((rows,i)=>{
    if (!rows.length) return;
    const subtotal=rows.reduce((sum,row)=>sum+row.sum,0);
    html+='<h3>'+names[i]+'</h3>';
    if (i===2) html+='<p>Требуется сверка строк журнала. Учтены только итоговые суммы актов.</p>';
    if (kind==='КС-2' && i!==2) {
      html+='<table><tr><th>Акт</th><th>Работа</th><th>Ед.</th><th>Объём</th><th>Цена</th><th>Сумма</th></tr>';
      for(const row of rows) html+='<tr><td>'+text(row.id)+'</td><td>'+text(row.name)+'</td><td>'+text(row.unit)+'</td><td>'+actQuantity(row.qty)+'</td><td>'+amount(row.price)+'</td><td>'+amount(row.sum)+'</td></tr>';
    } else {
      const byAct=new Map();
      rows.forEach(r=>byAct.set(r.id,(byAct.get(r.id)||0)+r.sum));
      html+='<table><tr><th>Акт</th><th>Сумма</th></tr>';
      for(const [id,sum] of byAct) html+='<tr><td>'+text(id)+'</td><td>'+amount(sum)+'</td></tr>';
    }
    html+='</table><table><tr><td>Итого по разделу</td><td>'+amount(subtotal)+'</td></tr></table>';
  });
  const label=acts.some(a=>a.sourceType==='brigade_contract')
    ? 'Стоимость работ по актам до удержаний '
    : (kind==='КС-2'?'ВСЕГО к оплате: ':'ИТОГО выполнено работ:');
  html+='<table><tr><td><b>'+label+'</b></td><td><b>'+amount(total)+'</b></td></tr></table>';
  return html+'<p>Сдал — '+text(sender)+'</p><p>Принял — '+text(receiver)+'</p></section>';
}
