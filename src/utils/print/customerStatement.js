import {customerActRows} from '../../features/customer-cabinet/actAmounts';
import {groupUnusedKs2ByContract, occupiedJournalSlice, occupiedKs2Quantities} from '../../features/documents/ks2Volumes';
import {customerProjectRecord} from '../../features/customer-cabinet/projectSelection';
import {docEsc} from '../documentFormatUtils';
import {companyOrganizationLine} from '../printDocumentShared';
import {formatRub} from '../formatMoney';
import {paymentKopecks} from '../paymentMoney';
import {actDate,actQuantity,actUnit} from './actAmounts';

const warn=message=>'<p role="alert">'+docEsc(message)+'</p>';
const text=value=>docEsc(String(value || '').trim() || 'не указано');
const sections=[
  ['sourceItems','Работы по смете'],
  ['additionalVolumeItems','Дополнительные объёмы'],
  ['outsideEstimateItems','Работы вне сметы'],
];

// Signed contractor acts determine eligibility and period only. Their rates,
// amounts and payees must never become values in a customer document.
export function customerStatement(kind,project,context,settings,selection) {
  const {workJournal,customerEstimates,offers,companyRequisites,companyName,projectDocuments}=context;
  const {acts,allActs,start,end,workIds}=selection;
  const selected=new Set(acts);
  const links=new Map();
  const journal=new Map();
  for(const row of workJournal) {
    if(!customerProjectRecord(row,project)) continue;
    if(journal.has(Number(row.id))) return warn('В журнале повторяются номера работ. Проверьте журнал.');
    journal.set(Number(row.id),row);
  }
  const occupiedQty=occupiedKs2Quantities(projectDocuments,project);
  const occupied=occupiedQty.size>0;
  const contractGroups=kind==='КС-3' ? groupUnusedKs2ByContract(projectDocuments,project,settings.contract) : [];
  const rows=[],previous=[];
  for(const act of allActs) {
    const ids=workIds(act);
    if(!ids.length || new Set(ids).size!==ids.length) return warn('Проверьте связь акта № '+act.id+' со строками журнала.');
    for(const id of ids) {
      if(links.has(id)) return warn('Работа № '+id+' попала в несколько актов. Проверьте документы до расчёта.');
      links.set(id,act.id);
      const work=journal.get(id);
      if(!work || work.status!=='Подтверждено') return warn('Проверьте подтверждение работы № '+id+' по акту № '+act.id+'.');
      if(selected.has(act)) {
        if(!occupied) rows.push(work);
        else {
          const slice=occupiedJournalSlice(work, occupiedQty.get(id) || 0);
          if(slice.previous) previous.push(slice.previous);
          if(slice.current) rows.push(slice.current);
        }
      } else if((act.periodEnd ?? act.period_end)<start) previous.push(work);
    }
  }
  let data={sourceItems:[],additionalVolumeItems:[],outsideEstimateItems:[]};
  if(!(kind==='КС-3' && contractGroups.length)) {
    try {
      // Also check the signed volume across periods, not just the selection.
      if(allActs.length!==acts.length) customerActRows(project,customerEstimates,[...links.keys()].map(id=>journal.get(id)),offers);
      data=customerActRows(project,customerEstimates,rows,offers,previous,{allowQuantitySplit:occupied});
    } catch {
      return warn('Проверьте привязку работ к строкам действующей сметы заказчика, единицы, объёмы и цены согласованных допработ.');
    }
  }
  const detailed=kind==='КС-2';
  const title=detailed?'Акт о приёмке выполненных работ':'Справка о стоимости выполненных работ';
  const customer=settings.customer||project.client||project.customerName;
  const contract=settings.contract||project.contractNumber||project.contract_number;
  const contractor=companyOrganizationLine(companyRequisites,companyName);
  const date=actDate(settings.date||selection.today);
  const receiver=settings.receiver||project.customerRepresentative;
  const missing=[settings.number,contract,customer,contractor,settings.sender,receiver,start,end,date].some(v=>!String(v||'').trim());
  let html='<section class="signed-statement"><h2>'+kind+' № '+text(settings.number)+' от '+text(date)+'</h2><h3>'+title+'</h3>'
    +'<p><b>Черновик для заказчика. '+(missing?'В разделе «Бухгалтерия» откройте «Документы» и заполните реквизиты. ':'')+'Проверьте перед подписанием.</b></p>'
    +'<p>Объект — '+text(project.name)+' · Договор — '+text(contract)+'</p>'
    +'<p>Период с '+text(actDate(start))+' по '+text(actDate(end))+'</p>'
    +'<p>Подрядчик — '+text(contractor)+'</p><p>Заказчик — '+text(customer)+'</p>'
    +'<p>Основание — подтверждённые объёмы по подписанным актам и расценки сметы заказчика с согласованными изменениями.</p>';
  if(kind==='КС-3' && contractGroups.length) {
    if(contractGroups.length>1 && !String(settings.contract||'').trim()) {
      html+='<p>На объекте есть подтверждённые КС-2 по разным договорам. Ниже каждая справка собрана отдельно.</p>';
    }
    for(const pending of contractGroups) {
      const basis=pending[0].partySnapshot?.contractBasis || {};
      const total=pending.reduce((sum,doc)=>sum+Math.round(Number(doc.amount||0)*100),0);
      if(!total) return warn('Проверьте суммы подтверждённых КС-2 перед формированием КС-3.');
      html+='<h3>Договор '+text(basis.number || pending[0].basisContractDocumentId || contract)
        +(basis.version ? ' · версия '+text(basis.version) : '')+'</h3>'
        +'<p>Подтверждённые КС-2, ещё не включённые в КС-3:</p><table><tr><th>КС-2</th><th>Сумма</th></tr>'
        +pending.map(doc=>'<tr><td>№ '+text(doc.number||doc.id)+'</td><td>'+formatRub(doc.amount)+'</td></tr>').join('')
        +'</table><table><tr><td><b>Стоимость выполненных работ</b></td><td><b>'+formatRub(total/100)+'</b></td></tr></table>'
        +'<p>Сумма КС-3 равна сумме этих актов одного договора и повторно с ними не складывается.</p>';
    }
    return html+'<p>Сдал — '+text(settings.sender)+'</p><p>Принял — '+text(receiver)+'</p></section>';
  }
  let total=0,number=0;
  let summary='<table><tr><th>Вид работ</th><th>Сумма</th></tr>';
  for(const [key,label] of sections) {
    if(!data[key].length) continue;
    let subtotal=0;
    if(detailed) html+='<h3>'+label+'</h3><table><tr><th>№</th><th>Работа</th><th>Ед.</th><th>Объём</th><th>Цена</th><th>Сумма</th></tr>';
    for(const row of data[key]) {
      const cents=paymentKopecks(row.total);
      if(!cents || !Number.isSafeInteger(total+cents) || !row.description) return warn('Проверьте наименование и цену работы в смете заказчика.');
      subtotal+=cents;
      total+=cents;
      if(detailed) html+='<tr><td>'+(++number)+'</td><td>'+text(row.description)+'</td><td>'+text(actUnit(row.unit))+'</td><td>'+actQuantity(row.quantity)+'</td><td>'+formatRub(row.pricePerUnit)+'</td><td>'+formatRub(row.total)+'</td></tr>';
    }
    if(detailed) html+='</table><table><tr><td>Итого по разделу</td><td>'+formatRub(subtotal/100)+'</td></tr></table>';
    else summary+='<tr><td>'+label+'</td><td>'+formatRub(subtotal/100)+'</td></tr>';
  }
  if(!total) return warn('Нет выполненных работ для расчёта по смете заказчика.');
  if(!detailed) html+=summary+'</table>';
  return html+'<table><tr><td><b>Стоимость выполненных работ</b></td><td><b>'+formatRub(total/100)+'</b></td></tr></table>'
    +'<p>Сдал — '+text(settings.sender)+'</p><p>Принял — '+text(receiver)+'</p></section>';
}
