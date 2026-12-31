import {companyStamp} from '../../utils/moscowTime';
import { requestAttention, responseDeadlineLabel } from './supplierDeadlines';
import { destinationLabel } from '../../utils/deliveryWarehouse';
export const registryStatusLabels = {'Ожидает ответа':'Новая', 'Получено':'Ждём решения заказчика', 'Утверждено':'КП выбрано', 'Отклонено':'Отклонено', 'Отозвано':'Отозвано'};
export const registryDate = (value,zone) => value ? companyStamp(value,zone) : 'Не указано';
const normalize = value => String(value || '').normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/ё/g,'е').trim();

// Both inputs are the complete, authorized inbox snapshot, not one display page.
export function registryRows(requests, offers, invoices=[], deliveries=[], now=Date.now()) {
  const grouped = new Map();
  offers.forEach(offer => {
    const id=String(offer.requestId);
    if (!grouped.has(id)) grouped.set(id,[]);
    grouped.get(id).push(offer);
  });
  const rows=requests.filter(request=>grouped.has(String(request.id))).flatMap(request=>{
    const quotes=grouped.get(String(request.id)).filter(offer=>offer.companyId==null || request.companyId==null || String(offer.companyId)===String(request.companyId));
    if(!quotes.length)return [];
    const dates=quotes.map(q=>q.requestedAt).filter(value=>value && !Number.isNaN(new Date(value).getTime())).sort((a,b)=>new Date(a)-new Date(b));
    let items=request.itemsJson || request.items || [];
    if (typeof items==='string') { try { items=JSON.parse(items); } catch { items=[]; } }
    if (!Array.isArray(items)) items=[];
    const material=items.map(item=>item?.materialName || item?.name).filter(Boolean).join(', ') || request.materialName || 'Материалы не указаны';
    const statuses=request.status==='Отменена' ? ['Заявка отменена'] : [...new Set(quotes.map(q=>q.status || 'Статус неизвестен'))];
    const waiting=quotes.filter(q=>q.status==='Ожидает ответа');
    const dueDates=(waiting.length?waiting:quotes).map(q=>q.responseDueAt).filter(v=>v && Number.isFinite(Date.parse(v))).sort((a,b)=>Date.parse(a)-Date.parse(b));
    const company=String(request.companyId || '');
    const companyName=request.companyName || (request.companyId ? 'Компания №'+request.companyId : 'Заказчик не указан');
    const project = request.project || 'Объект не указан';
    return [{attention:requestAttention(quotes,invoices,deliveries,now,request), responseDueAt:dueDates[0], id:request.id, company, companyName, customerLabel:company && !String(companyName).includes('№'+company) ? companyName+' · №'+company : companyName, material, project, deliveryDestination:destinationLabel(request.project, request.deliveryWarehouseTarget), requestedAt:dates[0], statuses, statusLabel:statuses.map(status=>registryStatusLabels[status] || status).join(' · ')}];
  });
  return rows;
}
export function filterRegistryRows(rows,{query='',company='',status='',attention=''}={}) {
  const term=normalize(String(query).trim().replace(/^№\s*/,''));
  return rows.filter(row=>(!attention || row.attention.includes(attention)) && (!company || row.company===company) && (!status || row.statuses.includes(status)) && (!term || normalize(`${row.id} ${row.material} ${row.project}`).includes(term)));
}
function csvCell(value) {
  const text=String(value ?? '');
  // Quote every field and neutralize formula prefixes even after whitespace/control chars.
  // eslint-disable-next-line no-control-regex -- CSV formula checks must include leading control characters.
  const safe=/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(text) || /^[\t\r\n]/.test(text) ? "'"+text : text;
  return '"'+safe.replace(/"/g,'""')+'"';
}
export function registryCsv(rows,zone) {
  const values=[['Заявка','Заказчик','Материалы','Объект','Запрос КП получен','Состояние КП',zone && zone!=='Europe/Moscow' ? 'Ответить до ('+zone+')' : 'Ответить до (МСК)'], ...rows.map(row=>[row.id,row.customerLabel || row.companyName,row.material,row.project,registryDate(row.requestedAt,zone),row.statusLabel,responseDeadlineLabel(row.responseDueAt,zone)])];
  return '\uFEFF'+values.map(row=>row.map(csvCell).join(';')).join('\r\n')+'\r\n';
}
export function downloadRegistryCsv(rows,zone) {
  const url=URL.createObjectURL(new Blob([registryCsv(rows,zone)],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url; link.download='supplier-requests.csv'; document.body.appendChild(link);
  link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
}
