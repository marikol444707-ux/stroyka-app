import {docEsc} from '../documentFormatUtils';
import {paymentKopecks, paymentLabel} from '../paymentMoney';
import {bookRates, includedVat, rateLabel} from './vatBook';

const text=value=>String(value ?? '').trim();
const positiveId=value=>/^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
const sameCompany=(a,b)=>positiveId(a) && positiveId(b) && Number(a)===Number(b);
const digits=(value, lengths)=>lengths.some(n=>new RegExp('^\\d{'+n+'}$').test(text(value)));
const day=value=>/^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString().slice(0,10)===value;

export const saleTypes={invoice:'Счёт на оплату',act:'Акт выполненных работ (услуг)',torg12:'Товарная накладная ТОРГ-12',upd:'Универсальный передаточный документ (УПД)'};
export const newSaleLine=()=>({name:'',unit:'',quantity:'',price:'',rate:'',code:'',okei:'',packaging:'',perPack:'',packs:'',grossWeight:''});

export function saleProfileReady(profile,companyId,type) {
  return sameCompany(profile?.companyId,companyId) && Boolean(text(profile?.fullName || profile?.shortName)
    && digits(profile?.inn,[10,12]) && text(profile?.legalAddress)
    && (type!=='invoice' || (text(profile?.bankName) && digits(profile?.bik,[9])
      && digits(profile?.rs,[20]) && digits(profile?.ks,[20]))));
}

// Quantities have at most 3 decimal places and prices are expressed in
// kopecks. Invoices and acts use VAT-inclusive prices; TORG-12 uses net prices.
// Round the line once; never total floating rubles.
function quantityMillis(value) {
  const match=/^(\d{1,8})(?:[.,](\d{1,3}))?$/.exec(text(value));
  if(!match) return null;
  return Number(match[1])*1000+Number((match[2]||'').padEnd(3,'0'));
}

export function calculateSaleLines(lines,type='invoice') {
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
    const exclusive=type==='torg12'||type==='upd';
    const rate=Number(line.rate==='none'?0:line.rate);
    const vat=exclusive?Math.floor(amount/100)*rate+Math.round((amount%100)*rate/100):includedVat(amount,line.rate);
    const rowNet=exclusive?amount:amount-vat, rowGross=exclusive?amount+vat:amount;
    if(!Number.isSafeInteger(rowGross)||(exclusive&&rowGross>99999999999999)) return null;
    if(type==='torg12' && ((text(line.okei) && !/^\d{3,4}$/.test(text(line.okei))) ||
      ['perPack','grossWeight'].some(key=>text(line[key]) && !quantityMillis(line[key])) ||
      (text(line.packs)&&(!/^\d{1,8}$/.test(text(line.packs))||Number(line.packs)<=0)))) return null;
    if(type==='upd' && (!/^\d{3,4}$/.test(text(line.okei)) || line.rate==='20')) return null;
    rows.push({name:text(line.name),unit:text(line.unit),quantity:text(line.quantity),price,rate:line.rate,
      gross:rowGross,net:rowNet,tax:vat,
      ...(type==='upd'?{okei:text(line.okei),code:text(line.code)}:{}),
      ...(type==='torg12'?{code:text(line.code),okei:text(line.okei),packaging:text(line.packaging),
        perPack:text(line.perPack),packs:text(line.packs),grossWeight:text(line.grossWeight)}:{})});
    gross+=rowGross;net+=rowNet;tax+=vat;
    if(!Number.isSafeInteger(gross)||!Number.isSafeInteger(net)||!Number.isSafeInteger(tax)||
      (exclusive&&gross>99999999999999)) return null;
  }
  return {rows,gross,net,tax};
}

function cargoPartyReady(draft,key,same) {
  return draft[key+'Mode']===same || (draft[key+'Mode']==='other' &&
    Boolean(text(draft[key+'Name'])&&text(draft[key+'Address'])));
}

function validUpd(draft,profile) {
  // Current ordinary ruble operations only. The first implementation does not
  // issue corrections or support excise, imports, traceability or foreign currency.
  if(!['1','2'].includes(draft.updStatus)||!['goods','services','mixed'].includes(draft.updKind)
    || draft.updScopeConfirmed!==true || draft.date<'2026-04-01'
    || !day(draft.transferDate)||draft.transferDate<'2026-04-01'
    || (text(draft.acceptDate)&&(!day(draft.acceptDate)||draft.acceptDate<draft.transferDate))
    || !text(draft.transferPosition)||!text(draft.transferPerson)) return false;
  if(draft.updKind!=='services'&&(!cargoPartyReady(draft,'shipper','seller')
    ||!cargoPartyReady(draft,'consignee','buyer'))) return false;
  if(draft.updStatus==='2') return true;
  if(digits(profile.inn,[10])&&!digits(profile.kpp,[9])) return false;
  if(digits(draft.customerInn,[10])&&!digits(draft.customerKpp,[9])) return false;
  if(digits(profile.inn,[12])&&(!digits(draft.updOgrnip,[15])
    || (text(profile.ogrn)&&text(profile.ogrn)!==text(draft.updOgrnip))
    || !day(draft.updOgrnipDate)||draft.updOgrnipDate>draft.date)) return false;
  if(!['none','yes'].includes(draft.updAdvanceMode)) return false;
  return draft.updAdvanceMode==='none'||Boolean(text(draft.updPaymentRefs)&&text(draft.updAdvanceRefs));
}

export function validateSaleDraft({type,profile,companyId,project,draft}) {
  if(!Object.prototype.hasOwnProperty.call(saleTypes,type)||!sameCompany(project?.companyId ?? project?.company_id,companyId)
    ||!positiveId(project?.id)||!text(project?.name)||!saleProfileReady(profile,companyId,type)) return false;
  return Boolean(draft && text(draft.number)&&day(draft.date)&&text(draft.customer)&&digits(draft.customerInn,[10,12])
    &&(!text(draft.customerKpp)||digits(draft.customerKpp,[9]))
    &&text(draft.customerAddress)&&text(draft.basis)
    &&(type!=='act'||(day(draft.from)&&day(draft.to)&&draft.from<=draft.to&&draft.to<=draft.date))
    &&(type!=='torg12'||(cargoPartyReady(draft,'shipper','seller')&&cargoPartyReady(draft,'consignee','buyer')
      &&((!text(draft.transportNumber)&&!text(draft.transportDate)) ||
      (text(draft.transportNumber)&&day(draft.transportDate)))))
    &&(type!=='upd'||validUpd(draft,profile))
    &&calculateSaleLines(draft.lines,type));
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
  const calc=calculateSaleLines(draft.lines,type);
  const title=saleTypes[type]+' № '+text(draft.number)+' от '+formatDate(draft.date);
  const invoice=type==='invoice';
  const seller=party(profile.fullName||profile.shortName,profile.inn,profile.kpp,profile.legalAddress);
  const buyer=party(draft.customer,draft.customerInn,draft.customerKpp,draft.customerAddress);
  const taxes=bookRates.filter(rate=>calc.rows.some(r=>r.rate===rate)).map(rate=>
    line(rate==='none'?'Без НДС': 'НДС '+rateLabel(rate),money(calc.rows.filter(r=>r.rate===rate).reduce((sum,r)=>sum+r.tax,0))+' руб.'));
  if(type==='upd') return buildUpd({profile,project,draft,calc,title,seller,buyer,taxes});
  if(type==='torg12') return buildTorg12({profile,project,draft,calc,title,seller,buyer,taxes});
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


function buildTorg12({profile,project,draft,calc,title,seller,buyer,taxes}) {
  const cargo=(key,same,details)=>draft[key+'Mode']===same?details:
    [draft[key+'Name'],draft[key+'Address']].map(text).join(', ');
  const sellerDetails=[seller,profile.bankName,profile.bik?'БИК '+profile.bik:'',profile.rs?'р/с '+profile.rs:'',
    profile.ks?'к/с '+profile.ks:''].filter(Boolean).join(', ');
  const buyerDetails=[buyer,text(draft.buyerBank)].filter(Boolean).join(', ');
  const heading=['№','Товар: наименование, характеристика, сорт, артикул','Код товара','Ед. изм.',
    'ОКЕИ','Упаковка','В одном месте','Мест, шт.','Масса брутто','Кол-во (нетто)',
    'Цена без НДС, руб.','Сумма без НДС, руб.','Ставка НДС','НДС, руб.','Всего, руб.'];
  const sizes=[3,18,6,5,5,6,5,5,6,6,8,7,5,7,8];
  // The wide table scrolls within the preview; the landscape print stylesheet
  // is applied only to this document layout in doPrint.
  const table='<table class="torg12-table" style="width:100%;border-collapse:collapse;table-layout:fixed;font-size:10px;min-width:900px">'+
    '<colgroup>'+sizes.map(size=>'<col style="width:'+size+'%">').join('')+'</colgroup>'+
    '<thead>'+row(heading,'th')+row(heading.map((_,i)=>i+1),'th')+'</thead><tbody>'+
    calc.rows.map((r,i)=>row([i+1,r.name,r.code,r.unit,r.okei,r.packaging,r.perPack,r.packs,r.grossWeight,
      r.quantity,money(r.price),money(r.net),rateLabel(r.rate),money(r.tax),money(r.gross)])).join('')+
    row(['','Всего по накладной','','','','','','','','','',money(calc.net),'',money(calc.tax),money(calc.gross)],'th')+
    '</tbody></table>';
  return '<section class="document-owned-requisites" data-print-layout="torg12-landscape" style="font-size:11px;color:#111;line-height:1.35;overflow-wrap:anywhere">'+
    '<p style="text-align:right;font-size:10px">Черновик по форме ТОРГ-12 · ОКУД 0302212 · не подписан и не проведён</p>'+
    '<h2>'+docEsc(title)+'</h2>'+
    line('Поставщик',sellerDetails)+line('Грузоотправитель',cargo('shipper','seller',sellerDetails))+
    line('Покупатель',buyerDetails)+line('Грузополучатель',cargo('consignee','buyer',buyerDetails))+
    line('Плательщик',buyerDetails)+line('Структурное подразделение',draft.division)+
    line('Объект',project.name)+line('Основание',draft.basis)+
    (draft.transportNumber?line('Транспортная накладная',draft.transportNumber+' от '+formatDate(draft.transportDate)):'')+
    table+'<div style="text-align:right;margin:14px 0">'+line('Количество позиций',calc.rows.length)+
    line('Итого без НДС',money(calc.net)+' руб.')+taxes.join('')+
    line('Всего НДС',money(calc.tax)+' руб.')+line('Всего по накладной',money(calc.gross)+' руб.')+'</div>'+
    '<p>Коды, упаковочные, транспортные и банковские реквизиты сверяются с первичными документами. Черновик не подтверждает передачу товара.</p>'+
    '<p>Отпуск разрешил: должность __________ подпись __________ Ф.И.О. '+docEsc(profile.directorName||'________________')+'</p>'+
    '<p>Главный бухгалтер: подпись __________ Ф.И.О. '+docEsc(profile.chiefAccountant||'________________')+'</p>'+
    '<p>Отпуск груза произвёл: должность __________ подпись __________ Ф.И.О. ________________</p>'+
    '<p>По доверенности № __________ от __________, выданной ________________________________</p>'+
    '<p>Груз принял: должность __________ подпись __________ Ф.И.О. ________________</p>'+
    '<p>Груз получил грузополучатель: должность __________ подпись __________ Ф.И.О. ________________</p>'+
    '<p>Дата отпуска __________ М.П. (при наличии) · Дата получения __________ М.П. (при наличии)</p></section>';
}


function buildUpd({profile,project,draft,calc,title,seller,buyer,taxes}) {
  const invoice=draft.updStatus==='1';
  const cargo=(key,same,details)=>draft.updKind==='services'?'—':draft[key+'Mode']===same?details:
    [draft[key+'Name'],draft[key+'Address']].map(text).join(', ');
  const dash='—';
  const total=money(calc.gross);
  const titleRef='УПД № '+text(draft.number)+' от '+formatDate(draft.date);
  const isIp=digits(profile.inn,[12]);
  // The VAT invoice columns follow the current numbering. Unsupported special
  // transactions are explicitly excluded in the draft form, rather than filling
  // their required attributes with fabricated data.
  const heading=invoice?
    ['№ (1)','Код (Б)','Наименование (1а)','Код вида товара (1б)','ОКЕИ (2)','Ед. изм. (2а)','Кол-во (3)',
      'Цена без НДС (4)','Без НДС (5)','Акциз (6)','Ставка (7)','НДС (8)','С НДС (9)',
      'Код страны (10)','Страна (10а)','Декларация / РНПТ (11)','ОКЕИ просл. (12)','Ед. просл. (12а)',
      'Кол-во просл. (13)','Стоимость просл. (14)']:
    ['№','Код','Наименование','ОКЕИ','Ед. изм.','Кол-во','Цена без НДС','Без НДС','Ставка','НДС','Всего'];
  const values=invoice?calc.rows.map((r,i)=>[i+1,r.code,r.name,dash,r.okei,r.unit,r.quantity,money(r.price),money(r.net),
    'Без акциза',rateLabel(r.rate),r.rate==='none'?'Без НДС':money(r.tax),money(r.gross),dash,dash,dash,dash,dash,dash,dash]):
    calc.rows.map((r,i)=>[i+1,r.code,r.name,r.okei,r.unit,r.quantity,money(r.price),money(r.net),rateLabel(r.rate),
      r.rate==='none'?'Без НДС':money(r.tax),money(r.gross)]);
  const totalRow=invoice?['','','Всего','','','','','',money(calc.net),'','',money(calc.tax),total,'','','','','','','']:
    ['','','Всего','','','','',money(calc.net),'',money(calc.tax),total];
  const sizes=invoice?[3,5,14,4,4,4,4,5,6,4,4,6,6,4,5,5,4,4,4,5]:[4,7,23,6,6,7,10,10,7,10,10];
  const table='<table class="upd-table" style="width:100%;border-collapse:collapse;table-layout:fixed;font-size:9px;min-width:1000px">'+
    '<colgroup>'+sizes.map(size=>'<col style="width:'+size+'%">').join('')+'</colgroup>'+
    '<thead>'+row(heading,'th')+'</thead><tbody>'+values.map(values=>row(values)).join('')+row(totalRow,'th')+'</tbody></table>';
  return '<section class="document-owned-requisites" data-print-layout="upd-landscape" style="font-size:11px;color:#111;line-height:1.35;overflow-wrap:anywhere">'+
    '<p style="text-align:right;font-size:10px">Черновик УПД · не подписан, не проведён, не отправлен</p>'+
    '<h2>'+docEsc(title)+'</h2>'+
    line('Статус',invoice?'1 — счёт-фактура и передаточный документ':'2 — только передаточный документ')+
    (invoice?line('Счёт-фактура (1)',titleRef)+line('Исправление (1а)',dash):'')+
    line('Продавец (2)',profile.fullName||profile.shortName)+line('Адрес (2а)',profile.legalAddress)+
    line('ИНН/КПП продавца (2б)',profile.inn+(profile.kpp?' / '+profile.kpp:''))+
    line('Грузоотправитель и адрес (3)',cargo('shipper','seller',seller))+
    line('Грузополучатель и адрес (4)',cargo('consignee','buyer',buyer))+
    (invoice?line('Платёжно-расчётные документы (5)',draft.updAdvanceMode==='yes'?draft.updPaymentRefs:dash)+
      line('Документ об отгрузке (5а)',titleRef)+
      line('Авансовые счета-фактуры и исправления (5б)',draft.updAdvanceMode==='yes'?draft.updAdvanceRefs:dash):'')+
    line('Покупатель (6)',draft.customer)+line('Адрес (6а)',draft.customerAddress)+
    line('ИНН/КПП покупателя (6б)',draft.customerInn+(draft.customerKpp?' / '+draft.customerKpp:''))+
    line('Плательщик',buyer)+line('Валюта (7)','Российский рубль, 643')+
    (invoice?line('Идентификатор государственного контракта (8)',text(draft.updGovernmentId)||dash):'')+
    line('Объект',project.name)+table+
    '<div style="text-align:right;margin:14px 0">'+line('Всего без НДС',money(calc.net)+' руб.')+taxes.join('')+
    line('Всего НДС',money(calc.tax)+' руб.')+line('Всего к оплате',total+' руб.')+'</div>'+
    (invoice?(isIp?line('Индивидуальный предприниматель / уполномоченное лицо','подпись __________ / '+(profile.directorName||'________________')+' / ОГРНИП '+text(draft.updOgrnip)+' от '+formatDate(draft.updOgrnipDate)):
      line('Руководитель или уполномоченное лицо','подпись __________ / '+(profile.directorName||'________________'))+
      line('Главный бухгалтер или уполномоченное лицо','подпись __________ / '+(profile.chiefAccountant||'________________'))):'')+
    '<h3>Передаточная часть</h3>'+line('Основание передачи (8)',draft.basis)+
    line('Данные о транспортировке (9)',draft.updTransport||dash)+
    line('Передал товар / работы (10)',draft.transferPosition+' / подпись __________ / '+draft.transferPerson)+
    line('Дата отгрузки / передачи (11)',formatDate(draft.transferDate))+
    line('Иные сведения о передаче (12)',draft.updNotes||dash)+
    line('Ответственный за оформление (13)',(draft.updSellerResponsible||'________________')+' / подпись __________')+
    line('Составитель со стороны продавца (14)',seller)+
    line('Получил / принял (15)','должность __________ / подпись __________ / Ф.И.О. ________________')+
    line('Дата получения / приёмки (16)',draft.acceptDate?formatDate(draft.acceptDate):'__________')+
    line('Иные сведения о приёмке (17)','________________')+
    line('Ответственный за оформление (18)',(draft.updBuyerResponsible||'________________')+' / подпись __________')+
    line('Составитель со стороны покупателя (19)',buyer)+
    '<p>Проверьте реквизиты, налоговый режим, основание, дату передачи и полномочия подписантов. Черновик для внутренних операций в рублях без импорта, экспорта, акциза и прослеживаемости; не подтверждает приёмку и не заменяет утверждённый или подписанный документ.</p></section>';
}
