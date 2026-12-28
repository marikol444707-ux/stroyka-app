import {docEsc} from '../documentFormatUtils';
import {paymentKopecks, paymentLabel} from '../paymentMoney';
import {bookRates, includedVat, rateLabel} from './vatBook';

const text=value=>String(value ?? '').trim();
const positiveId=value=>/^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
const sameCompany=(a,b)=>positiveId(a) && positiveId(b) && Number(a)===Number(b);
const digits=(value, lengths)=>lengths.some(n=>new RegExp('^\\d{'+n+'}$').test(text(value)));
const day=value=>/^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString().slice(0,10)===value;

export const saleTypes={invoice:'Счёт на оплату',act:'Акт выполненных работ (услуг)'};
export const newSaleLine=()=>({name:'',unit:'',quantity:'',price:'',rate:''});

export function saleProfileReady(profile,companyId,type) {
  return sameCompany(profile?.companyId,companyId) && Boolean(text(profile?.fullName || profile?.shortName)
    && digits(profile?.inn,[10,12]) && text(profile?.legalAddress)
    && (type!=='invoice' || (text(profile?.bankName) && digits(profile?.bik,[9])
      && digits(profile?.rs,[20]) && digits(profile?.ks,[20]))));
}

// Quantities have at most 3 decimal places and prices are expressed in
// kopecks, inclusive of VAT. Round the line once; never total floating rubles.
function quantityMillis(value) {
  const match=/^(\d{1,8})(?:[.,](\d{1,3}))?$/.exec(text(value));
  if(!match) return null;
  return Number(match[1])*1000+Number((match[2]||'').padEnd(3,'0'));
}

export function calculateSaleLines(lines) {
  if(!Array.isArray(lines)||!lines.length||lines.length>100) return null;
  const rows=[];
  let gross=0,net=0,tax=0;
  for(const line of lines) {
    if(!line || typeof line!=='object') return null;
    const qty=quantityMillis(line.quantity), price=paymentKopecks(line.price);
    if(!text(line.name)||!text(line.unit)||!qty||price===null||price<=0||!bookRates.includes(line.rate)) return null;
    const product=qty*price;
    if(!Number.isSafeInteger(product)||product>Number.MAX_SAFE_INTEGER-500) return null;
    const amount=Math.floor((product+500)/1000);
    if(amount<=0) return null;
    const vat=includedVat(amount,line.rate);
    rows.push({name:text(line.name),unit:text(line.unit),quantity:text(line.quantity),price,rate:line.rate,
      gross:amount,net:amount-vat,tax:vat});
    gross+=amount;net+=amount-vat;tax+=vat;
    if(!Number.isSafeInteger(gross)||!Number.isSafeInteger(net)||!Number.isSafeInteger(tax)) return null;
  }
  return {rows,gross,net,tax};
}

export function validateSaleDraft({type,profile,companyId,project,draft}) {
  if(!Object.prototype.hasOwnProperty.call(saleTypes,type)||!sameCompany(project?.companyId ?? project?.company_id,companyId)
    ||!positiveId(project?.id)||!text(project?.name)||!saleProfileReady(profile,companyId,type)) return false;
  return Boolean(draft && text(draft.number)&&day(draft.date)&&text(draft.customer)&&digits(draft.customerInn,[10,12])
    &&(!text(draft.customerKpp)||digits(draft.customerKpp,[9]))
    &&text(draft.customerAddress)&&text(draft.basis)
    &&(type!=='act'||(day(draft.from)&&day(draft.to)&&draft.from<=draft.to&&draft.to<=draft.date))
    &&calculateSaleLines(draft.lines));
}

const cellStyle='border:1px solid #444;padding:5px 4px;overflow-wrap:anywhere';
const cell=(value,tag='td')=>'<'+tag+' style="'+cellStyle+'">'+docEsc(value)+'</'+tag+'>';
const row=(values,tag='td')=>'<tr>'+values.map(value=>cell(value,tag)).join('')+'</tr>';
const line=(label,value)=>'<p style="margin:5px 0"><b>'+docEsc(label)+':</b> '+docEsc(value)+'</p>';
const party=(name,inn,kpp,address)=>[name,'ИНН '+inn,kpp?'КПП '+kpp:'',address].filter(Boolean).join(', ');
const formatDate=value=>value.split('-').reverse().join('.');
const money=paymentLabel;

export function buildCustomerSaleDraft(input) {
  if(!validateSaleDraft(input)) throw new Error('Проверьте реквизиты, основание, даты и все строки документа.');
  const {type,profile,project,draft}=input;
  const calc=calculateSaleLines(draft.lines);
  const title=saleTypes[type]+' № '+text(draft.number)+' от '+formatDate(draft.date);
  const invoice=type==='invoice';
  const seller=party(profile.fullName||profile.shortName,profile.inn,profile.kpp,profile.legalAddress);
  const buyer=party(draft.customer,draft.customerInn,draft.customerKpp,draft.customerAddress);
  const taxes=bookRates.filter(rate=>calc.rows.some(r=>r.rate===rate)).map(rate=>
    line(rate==='none'?'Без НДС': 'НДС '+rateLabel(rate),money(calc.rows.filter(r=>r.rate===rate).reduce((sum,r)=>sum+r.tax,0))+' руб.'));
  return '<section class="document-owned-requisites" style="font-size:12px;color:#111;line-height:1.35;overflow-wrap:anywhere">'+
    '<p style="text-align:right;font-size:11px">Черновик · не подписан и не проведён</p>'+
    '<h2 style="margin:12px 0">'+docEsc(title)+'</h2>'+
    line(invoice?'Поставщик (получатель платежа)':'Исполнитель',seller)+
    (invoice?line('Банк',profile.bankName)+line('БИК',profile.bik)+line('Расчётный счёт',profile.rs)+line('Корреспондентский счёт',profile.ks):'')+
    line('Заказчик',buyer)+line('Объект',project.name)+line('Основание',draft.basis)+
    (!invoice?line('Период выполнения',formatDate(draft.from)+' — '+formatDate(draft.to)):'')+
    '<table style="width:100%;border-collapse:collapse;table-layout:auto;margin-top:12px"><thead>'+
    row(['№','Наименование','Ед. изм.','Кол-во','Цена с НДС, руб.','Без НДС, руб.','Ставка','НДС, руб.','Сумма, руб.'],'th')+
    '</thead><tbody>'+calc.rows.map((r,i)=>row([i+1,r.name,r.unit,r.quantity,money(r.price),money(r.net),
      rateLabel(r.rate),money(r.tax),money(r.gross)])).join('')+'</tbody></table>'+
    '<div style="text-align:right;margin:14px 0">'+line('Итого без НДС',money(calc.net)+' руб.')+taxes.join('')+
    line('Всего НДС',money(calc.tax)+' руб.')+line(invoice?'Всего к оплате':'Всего по акту',money(calc.gross)+' руб.')+'</div>'+
    (invoice?'<p>Счёт не подтверждает оплату, отгрузку или приёмку.</p>':
      '<p>Работы (услуги), указанные в таблице, подлежат проверке и приёмке сторонами. Подписи сторон:</p>')+
    '<p style="margin-top:24px">'+docEsc(invoice?'Руководитель':'Исполнитель')+' __________ / '+docEsc(profile.directorName||'________________')+' /</p>'+
    (invoice?'<p>Главный бухгалтер __________ / '+docEsc(profile.chiefAccountant || '________________')+' /</p>':
      '<p>Заказчик __________ / __________________ /</p>')+
    '<p>М.П. (при наличии)</p></section>';
}
