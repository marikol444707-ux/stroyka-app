import {docEsc} from '../documentFormatUtils';
import {paymentKopecks, paymentLabel} from '../paymentMoney';

export const bookRates = ['22','20','10','7','5','0','none'];
export const rateLabel = rate => rate==='none' ? 'Без НДС' : rate+'%';

export function includedVat(cents, rate) {
  if (!Number.isSafeInteger(cents) || cents<0 || !bookRates.includes(rate)) return null;
  if (rate==='none') return 0;
  const n=Number(rate), divisor=100+n;
  return Math.floor(cents/divisor)*n + Math.round((cents%divisor)*n/divisor);
}

const check = ok => { if (!ok) throw new Error('Проверьте документы и суммы за период.'); };
const positive = value => Number.isSafeInteger(Number(value)) && Number(value)>0;
const day = value => {
  const d=String(value || '').slice(0,10);
  check(/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d);
  return d;
};

// Internal reconciliation only. A KS-3 groups the same works as the KS-2s.
// Neither it nor a payment to a worker is another sale.
export function vatBookRows(from,to,{companyId,projectDocuments,supplierInvoices}) {
  check(positive(companyId) && day(from)===from && day(to)===to && from<=to);
  check(Array.isArray(projectDocuments) && Array.isArray(supplierInvoices));
  const owner=row=>{
    check(positive(row?.companyId));
    return Number(row.companyId)===Number(companyId);
  };
  const purchases=[], sales=[], seen=new Set();
  function add(list,row) {
    const key=(list===sales?'sale':'purchase')+Number(row.id);
    check(positive(row.id) && !seen.has(key) && row.amount!==null);
    seen.add(key);
    list.push(row);
  }
  for(const invoice of supplierInvoices.filter(owner)) {
    if (!['Утверждён','Оплачен','Частично оплачен'].includes(invoice.status)) continue;
    const date=day(invoice.invoiceDate);
    if(date<from || date>to) continue;
    const amount=paymentKopecks(invoice.amount), tax=paymentKopecks(invoice.vatAmount);
    check(tax!==null && tax<=amount);
    add(purchases,{id:invoice.id,number:invoice.invoiceNumber || invoice.id,date,
      party:invoice.supplierName,amount,tax});
  }
  for(const doc of projectDocuments.filter(owner)) {
    if(doc.side!=='customer' || doc.docType!=='Акт КС-2' || doc.signStatus!=='Подписан') continue;
    const snapshot=doc.partySnapshot, saved=snapshot?.document;
    const date=day(saved?.date || doc.docDate);
    if(date<from || date>to) continue;
    const amount=paymentKopecks(doc.amount);
    check(snapshot?.bothSignaturesVerified===true && snapshot.frozenBy?.role==='директор'
      && doc.partySnapshotHash && Number(snapshot.executor?.companyId)===Number(companyId)
      && positive(doc.projectId) && Number(snapshot.project?.id)===Number(doc.projectId)
      && Number(saved?.id)===Number(doc.id) && amount>0 && paymentKopecks(saved.amount)===amount);
    add(sales,{id:doc.id,number:saved.number || doc.id,date,amount,
      party:snapshot.customer?.fullName || snapshot.customer?.name || doc.counterparty,
      project:snapshot.project.name || doc.projectName});
  }
  return {purchases,sales};
}

const money = cents => paymentLabel(cents)+' ₽';
const row = (cells,tag='td') => '<tr>'+cells.map((cell,index)=>'<'+tag+' style="border:1px solid #999;padding:4px'+
  ((index===3||index===5)?';white-space:nowrap;overflow-wrap:normal':'')+'">'+docEsc(cell)+'</'+tag+'>').join('')+'</tr>';
function table(title,rows) {
  let total=0,tax=0;
  let html='<h3>'+title+'</h3>';
  if(!rows.length) return html+'<p>За период подходящих документов нет.</p>';
  html+='<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:11px">'
    +row(['Дата','№','Контрагент / объект','Сумма','Ставка или источник','В том числе НДС'],'th');
  for(const item of rows) {
    total+=item.amount;
    tax+=item.tax;
    check(item.tax!==null && Number.isSafeInteger(total) && Number.isSafeInteger(tax));
    html+=row([item.date,item.number,[item.party,item.project].filter(Boolean).join(' · ') || '—',
      money(item.amount),item.rate?rateLabel(item.rate):'По счёту',money(item.tax)]);
  }
  return html+row(['Итого','','',money(total),'',money(tax)],'th')+'</table></div>';
}

export function buildVATBookDocContent(from,to,context={}) {
  try {
    const {purchases,sales}=vatBookRows(from,to,context);
    const req=context.companyRequisites;
    const company=Number(req?.companyId)===Number(context.companyId) && (req.fullName || req.shortName);
    const rated=sales.map(item=>{
      const rate=context.rates?.[item.id];
      return {...item,rate,tax:includedVat(item.amount,rate)};
    });
    return '<section style="overflow-wrap:anywhere"><h2>Книга покупок и продаж · сверка НДС</h2>'
      +'<p>'+docEsc(company || 'Компания № '+Number(context.companyId))+' · '+docEsc(from)+' — '+docEsc(to)+'</p>'
      +'<p>Внутренний расчёт по доступным документам. Ставки по КС-2 выбраны при печати. Право на вычет и налог к уплате требуют отдельной проверки.</p>'
      +table('Покупки · утверждённые и оплаченные счета поставщиков',purchases)
      +table('Продажи · подтверждённые КС-2 заказчика',rated)+'</section>';
  } catch {
    return '<p role="alert">Не удалось сверить документы и ставки НДС за период.</p>';
  }
}
