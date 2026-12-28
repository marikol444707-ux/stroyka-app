import {docEsc} from '../documentFormatUtils';
import {paymentKopecks,paymentLabel} from '../paymentMoney';

const text=value=>String(value??'').trim();
const id=value=>/^[1-9]\d*$/.test(String(value))&&Number.isSafeInteger(Number(value));
const same=(a,b)=>id(a)&&id(b)&&Number(a)===Number(b);
const day=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)
  &&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const signedCents=value=>{
  const raw=text(value);
  const cents=paymentKopecks(raw.startsWith('-')?raw.slice(1):raw);
  return cents===null?null:raw.startsWith('-')?-cents:cents;
};
const check=ok=>{if(!ok) throw new Error('Проверьте компанию, карточку поставщика и полноту журнала оплат.');};
const maxCents=99999999999999;
const safe=value=>Number.isSafeInteger(value)&&Math.abs(value)<=maxCents;
const inPeriod=(date,from,to)=>day(date)&&date>=from&&date<=to;
const inn=value=>/^\d{10}(?:\d{2})?$/.test(text(value));

export function supplierReconciliationParties(companyId,profile,suppliers) {
  check(same(profile?.companyId,companyId)&&Array.isArray(suppliers));
  // A platform/global supplier list is not a company-owned directory.
  check(suppliers.every(s=>same(s?.companyId,companyId)&&id(s.id)));
  const seen=new Set();
  return {company:{companyId:Number(companyId),name:text(profile.fullName||profile.shortName),
    inn:text(profile.inn),kpp:text(profile.kpp)},suppliers:suppliers.map(s=>{
    check(!seen.has(Number(s.id)));
    seen.add(Number(s.id));
    return {companyId:Number(companyId),id:Number(s.id),name:text(s.name),inn:text(s.inn),kpp:text(s.kpp),
      related:Array.isArray(s.relatedSupplierIds)?s.relatedSupplierIds.filter(x=>id(x)&&!same(x,s.id)).length:0};
  })};
}

const operationTitles={payment:'Оплата поставщику',refund:'Возврат поставщиком',reversal:'Сторно денежной операции'};

// Only real cash operations of the exact selected payer/supplier. Never sum
// project_payments or mirrored invoice/warehouse rows on top of this journal.
export async function readSupplierPaymentHistory(read,companyId,supplierId,{limit=100,maxPages=20}={}) {
  check(id(companyId)&&id(supplierId)&&Number.isInteger(limit)&&limit>0&&limit<=100
    &&Number.isInteger(maxPages)&&maxPages>0&&maxPages<=20);
  let before=null;
  const ids=new Set(),cashIds=new Set(),rows=[],nonCash=[];
  for(let page=0;page<maxPages;page++) {
    const path='/companies/'+Number(companyId)+'/supplier-payments?limit='+limit+'&payerCompanyId='+Number(companyId)
      +'&supplierId='+Number(supplierId)+(before===null?'':'&beforeId='+before);
    const data=await read(path);
    check(data?.schemaVersion===1&&same(data.companyId,companyId)&&Array.isArray(data.items)
      &&data.items.length<=limit&&typeof data.hasMore==='boolean');
    let last=before;
    for(const op of data.items) {
      check(same(op?.companyId,companyId)&&same(op.payerCompanyId,companyId)&&same(op.supplierId,supplierId)
        &&id(op.operationId)&&!ids.has(Number(op.operationId))&&(last===null||Number(op.operationId)<last)
        &&id(op.documentId)&&['invoice','warehouse'].includes(op.documentKind)&&day(op.paidAt)
        &&['payment','refund','reversal','credit'].includes(op.kind)&&typeof op.nonCash==='boolean');
      last=Number(op.operationId);ids.add(last);
      const amount=paymentKopecks(op.amount),signed=signedCents(op.signedAmount);
      check(amount>0&&signed!==null&&safe(signed));
      const basis=(op.documentKind==='invoice'?'счёт':'накладная')+' (ID '+Number(op.documentId)+')';
      if(op.nonCash) {
        check((op.kind==='credit'||op.kind==='reversal')&&signed===0&&op.projectPaymentId==null);
        nonCash.push({date:op.paidAt,description:(op.kind==='credit'?'Неденежная корректировка':'Сторно неденежной корректировки')+' · '+basis,
          amount,operationId:last});
      } else {
        check(id(op.projectPaymentId)&&!cashIds.has(Number(op.projectPaymentId))
          &&Math.abs(signed)===amount&&op.kind!=='credit'
          &&(op.kind==='payment'?signed>0:op.kind==='refund'?signed<0:signed!==0));
        cashIds.add(Number(op.projectPaymentId));
        rows.push({key:'cash:'+last,date:op.paidAt,description:operationTitles[op.kind]+' · '+basis+' · операция № '+last,
          debit:signed>0?signed:0,credit:signed<0?-signed:0});
      }
    }
    if(!data.hasMore) {
      check(data.nextCursor==null);
      return {companyId:Number(companyId),supplierId:Number(supplierId),rows,nonCash};
    }
    check(data.items.length===limit&&id(data.nextCursor)&&Number(data.nextCursor)===last);
    before=last;
  }
  throw new Error('Журнал превышает безопасный предел выборки. Черновик по неполному журналу недоступен.');
}

export const newSupplierReconciliationRow=()=>({date:'',description:'',kind:'',amount:''});
export const supplierBalanceText=value=>value===0?'Задолженности по указанным операциям нет':
  paymentLabel(Math.abs(value))+' ₽ · '+(value>0?'долг покупателя поставщику':'долг поставщика покупателю');

export function supplierReconciliationDraft({company,supplier,history,from,to,opening,manual}) {
  if(!same(company?.companyId,supplier?.companyId)||!same(history?.companyId,company?.companyId)
    ||!same(history?.supplierId,supplier?.id)||!text(company?.name)||!inn(company?.inn)
    ||!text(supplier?.name)||!inn(supplier?.inn)||!day(from)||!day(to)||from>to
    ||!Array.isArray(history?.rows)||!Array.isArray(history?.nonCash)||!Array.isArray(manual)||manual.length>100) return null;
  const start=signedCents(opening);
  if(start===null||!safe(start)) return null;
  const rows=history.rows.filter(r=>inPeriod(r.date,from,to));
  const keys=new Set(rows.map(r=>[r.date,r.description,r.debit,r.credit].join('|')));
  if(keys.size!==rows.length) return null;
  for(let i=0;i<manual.length;i++) {
    const row=manual[i],amount=paymentKopecks(row?.amount);
    if(!inPeriod(row?.date,from,to)||!text(row?.description)||!['debit','credit'].includes(row.kind)||!amount) return null;
    const entry={key:'manual:'+i,date:row.date,description:text(row.description),
      debit:row.kind==='debit'?amount:0,credit:row.kind==='credit'?amount:0,manual:true};
    const key=[entry.date,entry.description,entry.debit,entry.credit].join('|');
    if(keys.has(key)) return null;
    keys.add(key);rows.push(entry);
  }
  let debit=0,credit=0;
  for(const row of rows) {
    if(!safe(row.debit)||!safe(row.credit)||row.debit<0||row.credit<0||Boolean(row.debit)===Boolean(row.credit)) return null;
    debit+=row.debit;credit+=row.credit;
    if(!safe(debit)||!safe(credit)) return null;
  }
  const closing=start+credit-debit;
  if(!safe(closing)) return null;
  rows.sort((a,b)=>a.date.localeCompare(b.date)||a.key.localeCompare(b.key));
  return {start,debit,credit,closing,rows,nonCash:history.nonCash.filter(r=>inPeriod(r.date,from,to))};
}

const cell=(value,tag='td')=>'<'+tag+' style="border:1px solid #444;padding:5px;overflow-wrap:anywhere">'+docEsc(value)+'</'+tag+'>';
const row=(values,tag='td')=>'<tr>'+values.map(value=>cell(value,tag)).join('')+'</tr>';
const party=p=>[p.name,'ИНН '+p.inn,p.kpp?'КПП '+p.kpp:''].filter(Boolean).join(', ');

export function buildSupplierReconciliationDraft(input) {
  const report=supplierReconciliationDraft(input);
  if(!report) throw new Error('Проверьте исходные данные акта сверки.');
  const {company,supplier,from,to}=input;
  return '<section class="document-owned-requisites" style="color:#111;font-size:12px;overflow-wrap:anywhere">'+
    '<p style="text-align:right">Черновик · не подписан</p><h2>Акт сверки взаиморасчётов с поставщиком</h2>'+
    '<p>Период: '+docEsc(from)+' — '+docEsc(to)+'</p><p>Покупатель: '+docEsc(party(company))+'</p>'+
    '<p>Поставщик: '+docEsc(party(supplier))+' · карточка № '+docEsc(supplier.id)+'</p>'+
    '<p>По данным покупателя: дебет — уменьшение долга поставщику, кредит — увеличение.</p>'+
    '<p>Начальное сальдо (введено при сверке): '+docEsc(supplierBalanceText(report.start))+'</p>'+
    '<table style="width:100%;border-collapse:collapse"><thead>'+row(['Дата','Основание','Дебет, ₽','Кредит, ₽'],'th')+'</thead><tbody>'+
    report.rows.map(r=>row([r.date,r.description+(r.manual?' · по первичке':' · журнал оплат'),
      r.debit?paymentLabel(r.debit):'—',r.credit?paymentLabel(r.credit):'—'])).join('')+
    row(['','Обороты',paymentLabel(report.debit),paymentLabel(report.credit)],'th')+'</tbody></table>'+
    '<p><b>Конечное сальдо по указанным операциям: '+docEsc(supplierBalanceText(report.closing))+'</b></p>'+
    '<p>Начальное сальдо, принятые поставки, неденежные корректировки и прежние оплаты необходимо сверить по первичным документам. '+
    'Счета и зеркальные складские записи не включены автоматически. Черновик не подтверждает задолженность до согласования сторон.</p>'+
    '<p>Покупатель __________________ / __________________ /</p><p>Поставщик __________________ / __________________ /</p></section>';
}
