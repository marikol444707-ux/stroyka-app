import {docEsc} from '../documentFormatUtils';
import {paymentKopecks,paymentLabel} from '../paymentMoney';

const id=value=>/^[1-9]\d*$/.test(String(value))&&Number.isSafeInteger(Number(value));
const same=(a,b)=>id(a)&&id(b)&&Number(a)===Number(b);
const text=value=>String(value??'').trim();
const day=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&Number.isFinite(Date.parse(value))
  &&new Date(value).toISOString().slice(0,10)===value;
const check=ok=>{if(!ok) throw new Error('Проверьте подтверждённые документы и связанные поступления.');};
const signedCents=value=>{
  const raw=text(value);
  return raw.startsWith('-')?((cents)=>cents===null?null:-cents)(paymentKopecks(raw.slice(1))):paymentKopecks(raw);
};
const inPeriod=(date,from,to)=>day(date)&&date>=from&&date<=to;
const sumSafe=(a,b)=>{const total=a+b;check(Number.isSafeInteger(total));return total;};

export function reconciliationContracts(companyId,project,documents,payments) {
  check(same(companyId,project?.companyId??project?.company_id)&&id(project.id)&&Array.isArray(documents)&&Array.isArray(payments));
  const groups=new Map(),paidDocs=new Map(),seenKs2=new Set();
  let unverified=0;
  for(const doc of documents) {
    if(!same(doc?.companyId,companyId)||!same(doc.projectId,project.id)||doc.side!=='customer'
      ||doc.docType!=='Акт КС-3'||doc.signStatus!=='Подписан') continue;
    const s=doc.partySnapshot, d=s?.document,c=s?.contractBasis, customer=s?.customer, executor=s?.executor;
    const amount=paymentKopecks(doc.amount);
    if(!(doc.partySnapshotHash&&s?.documentKind==='customerWorkAct'&&s.bothSignaturesVerified===true
      &&s.frozenBy?.role==='директор'&&same(executor?.companyId,companyId)&&same(s.project?.id,project.id)
      &&same(d?.id,doc.id)&&d.documentType==='Акт КС-3'&&id(c?.documentId)&&text(c.partySnapshotHash)
      &&id(customer?.clientId)&&text(customer.fullName)&&text(customer.inn)&&text(executor.fullName)&&text(executor.inn)
      &&text(c.number)&&text(d.number)&&day(d.date)&&amount>0&&paymentKopecks(d.amount)===amount
      &&Array.isArray(s.includedKs2)&&s.includedKs2.length)) {
      unverified++;continue;
    }
    const items=new Set();
    let included=0;
    for(const item of s.includedKs2) {
      const cents=paymentKopecks(item.amount);
      check(id(item.documentId)&&!items.has(Number(item.documentId))&&!seenKs2.has(Number(item.documentId))&&cents>0);
      items.add(Number(item.documentId));included=sumSafe(included,cents);
    }
    check(included===amount&&!paidDocs.has(Number(doc.id)));
    items.forEach(item=>seenKs2.add(item));
    const key=String(c.documentId);
    if(!groups.has(key)) groups.set(key,{key,companyId:Number(companyId),projectId:Number(project.id),
      projectName:s.project.name||project.name,contract:c,executor,customer,rows:[]});
    const group=groups.get(key);
    check(group.contract.partySnapshotHash===c.partySnapshotHash&&same(group.customer.clientId,customer.clientId)
      &&group.customer.inn===customer.inn);
    group.rows.push({key:'ks3:'+doc.id,date:d.date,description:'КС-3 № '+d.number,debit:amount,credit:0});
    paidDocs.set(Number(doc.id),group);
  }
  const exact=payments.filter(p=>same(p?.companyId,companyId));
  const byId=new Map();
  for(const p of exact) {
    if(!id(p.id)) continue;
    check(!byId.has(Number(p.id)));byId.set(Number(p.id),p);
  }
  let pendingCredits=false;
  for(const p of exact) {
    if(Array.isArray(p.advanceCredits)&&p.advanceCredits.some(c=>paidDocs.has(Number(c.documentId)))) pendingCredits=true;
    const reversal=id(p.reversedCustomerReceiptId)?byId.get(Number(p.reversedCustomerReceiptId)):null;
    const linked=p.customerActDocumentId??reversal?.customerActDocumentId;
    const group=paidDocs.get(Number(linked));
    if(!group) continue;
    const cents=signedCents(p.amount);
    // Exclude other types of payments and never infer identity by object name.
    check(id(p.id)&&!p.sourceKind&&!p.expenseId&&!p.ownExpenseId&&!p.npdReceipt&&day(p.date)
      &&cents!==null&&cents!==0&&
      (same(p.projectId,project.id)||(!p.projectId&&reversal&&same(reversal.projectId,project.id))));
    if(cents<0) {
      check(reversal&&same(reversal.customerActDocumentId,linked)&&same(reversal.customerReceiptReversalId,p.id)
        &&same(reversal.projectId,project.id)&&signedCents(reversal.amount)===-cents);
    } else check(!p.reversedCustomerReceiptId);
    group.rows.push({key:'payment:'+p.id,date:p.date,
      description:(cents>0?'Поступление':'Сторно поступления')+' № '+p.id,debit:cents<0?-cents:0,credit:cents>0?cents:0});
  }
  return {contracts:[...groups.values()],unverified,pendingCredits};
}

export const newReconciliationRow=()=>({date:'',description:'',kind:'',amount:''});

export function reconcileDraft(group,from,to,opening,manual) {
  try {
    check(group&&day(from)&&day(to)&&from<=to&&Array.isArray(manual)&&manual.length<=100);
    const start=signedCents(opening);
    check(start!==null);
    const rows=group.rows.filter(row=>inPeriod(row.date,from,to));
    const seen=new Set(rows.map(row=>row.key));
    check(seen.size===rows.length);
    manual.forEach((row,index)=>{
      const cents=paymentKopecks(row.amount);
      check(inPeriod(row.date,from,to)&&text(row.description)&&cents>0&&['debit','credit'].includes(row.kind));
      rows.push({key:'manual:'+index,date:row.date,description:'Уточнение: '+text(row.description),
        debit:row.kind==='debit'?cents:0,credit:row.kind==='credit'?cents:0});
    });
    let debit=0,credit=0;
    rows.forEach(row=>{debit=sumSafe(debit,row.debit);credit=sumSafe(credit,row.credit);});
    const closing=sumSafe(sumSafe(start,debit),-credit);
    return {start,debit,credit,closing,rows:rows.sort((a,b)=>a.date.localeCompare(b.date)||a.key.localeCompare(b.key))};
  } catch {return null;}
}

export const balanceText=cents=>cents===0?'0,00 ₽':(cents>0?'Долг заказчика':'Долг исполнителя')+' · '+paymentLabel(Math.abs(cents))+' ₽';
const td=(value,tag='td')=>'<'+tag+' style="border:1px solid #444;padding:5px;overflow-wrap:anywhere">'+docEsc(value)+'</'+tag+'>';
const row=(values,tag='td')=>'<tr>'+values.map(value=>td(value,tag)).join('')+'</tr>';

export function buildReconciliationDraft(group,from,to,opening,manual) {
  const report=reconcileDraft(group,from,to,opening,manual);
  if(!report) throw new Error('Уточните даты и суммы.');
  return '<section class="document-owned-requisites" style="font-size:12px;color:#111;overflow-wrap:anywhere">'+
    '<p style="text-align:right">Черновик · не подписан</p><h2>Акт сверки взаиморасчётов</h2>'+
    '<p>За период '+docEsc(from)+' — '+docEsc(to)+'</p>'+
    '<p>Исполнитель: '+docEsc(group.executor.fullName)+' · ИНН '+docEsc(group.executor.inn)+'</p>'+
    '<p>Заказчик: '+docEsc(group.customer.fullName)+' · ИНН '+docEsc(group.customer.inn)+'</p>'+
    '<p>Объект: '+docEsc(group.projectName)+'; договор № '+docEsc(group.contract.number)+' от '+docEsc(group.contract.date)+'</p>'+
    '<p>Начальное сальдо (введено при сверке): '+docEsc(balanceText(report.start))+'</p>'+
    '<table style="width:100%;border-collapse:collapse"><thead>'+row(['Дата','Основание','Дебет, ₽','Кредит, ₽'],'th')+'</thead><tbody>'+
    report.rows.map(r=>row([r.date,r.description,r.debit?paymentLabel(r.debit):'—',r.credit?paymentLabel(r.credit):'—'])).join('')+
    row(['','Обороты',paymentLabel(report.debit),paymentLabel(report.credit)],'th')+'</tbody></table>'+
    '<p><b>Конечное сальдо по указанным операциям: '+docEsc(balanceText(report.closing))+'</b></p>'+
    '<p>По данным исполнителя; начальное сальдо, незачисленные авансы и прочие операции сверяются по первичным документам. Не является подтверждением задолженности до согласования сторон.</p>'+
    '<p>Исполнитель __________________ / __________________ /</p><p>Заказчик __________________ / __________________ /</p></section>';
}
