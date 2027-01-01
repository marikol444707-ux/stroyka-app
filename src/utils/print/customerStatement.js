import {customerActRows} from '../../features/customer-cabinet/actAmounts';
import {occupiedJournalSlice, occupiedKs2Quantities} from '../../features/documents/ks2Volumes';
import {customerProjectRecord} from '../../features/customer-cabinet/projectSelection';
import {docEsc,normalizeDocDate} from '../documentFormatUtils';
import {confirmedKs3,ksHeader,ksTotals,ks3Table,validKsScope} from './ksForms';
import {formatRub} from '../formatMoney';
import {paymentKopecks} from '../paymentMoney';
import {actQuantity,actUnit} from './actAmounts';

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
  const {workJournal,customerEstimates,offers,projectDocuments}=context;
  const {acts,allActs,start,end,workIds}=selection;
  // A direct preview may have signed customer KS-2s without any contractor acts.
  if(kind==='КС-3') {
    const certificate=confirmedKs3(project,context,settings,start,end,selection.today);
    if(certificate) return certificate;
  }
  const selected=new Set(acts);
  const links=new Map();
  const journal=new Map();
  for(const row of workJournal) {
    if(!customerProjectRecord(row,project)) continue;
    if(journal.has(Number(row.id))) return warn('В журнале повторяются номера работ. Проверьте журнал.');
    journal.set(Number(row.id),row);
  }
  const docs=(projectDocuments || []).filter(doc=>customerProjectRecord(doc,project));
  const occupiedQty=occupiedKs2Quantities(docs,project);
  const occupied=occupiedQty.size>0;
  const beforeYear=[],throughEnd=[];
  const rows=[],previous=[];
  for(const act of allActs) {
    const periodEnd=normalizeDocDate(act.periodEnd ?? act.period_end);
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
      } else if(periodEnd<start) previous.push(work);
      if(periodEnd<=end) throughEnd.push(work);
      if(periodEnd<end.slice(0,4)+'-01-01') beforeYear.push(work);
    }
  }
  let data={sourceItems:[],additionalVolumeItems:[],outsideEstimateItems:[]};
  const excludedEntries = new Set();
  const rememberExcluded = rows => (rows?.excludedEntries || []).forEach(id => excludedEntries.add(String(id)));
  let cumulative=0, priorYears=0;
  try {
      // Also check the signed volume across periods, not just the selection.
      if(allActs.length!==acts.length) rememberExcluded(customerActRows(project,customerEstimates,[...links.keys()].map(id=>journal.get(id)),offers));
      data=customerActRows(project,customerEstimates,rows,offers,previous,{allowQuantitySplit:occupied,printReferences:true});
      rememberExcluded(data);
      if(kind==='КС-3') {
        const sum=entries => {
          if (!entries.length) return 0;
          try {
            const rows = customerActRows(project, customerEstimates, entries, offers);
            rememberExcluded(rows);
            return Object.values(rows).flat().reduce((n, row) => n + paymentKopecks(row.total), 0);
          } catch (error) {
            const allUnlinked = entries.every(entry => !entry?.unexpectedWorkId
              && [entry?.estimateItemKey ?? entry?.estimate_item_key, entry?.itemId ?? entry?.item_id,
                entry?.contractItemId ?? entry?.contract_item_id]
                .every(value => value === null || value === undefined || String(value) === ''));
            if (!allUnlinked) throw error;
            entries.forEach(entry => excludedEntries.add(String(entry?.id ?? '?')));
            return 0;
          }
        };
        cumulative=sum(throughEnd);
        priorYears=sum(beforeYear);
      }
  } catch {
    return warn('Проверьте привязку работ к строкам действующей сметы заказчика, единицы, объёмы и цены согласованных допработ.');
  }
  const detailed=kind==='КС-2';
  const contracts=docs.filter(doc=>doc.side==='customer' && doc.signStatus==='Подписан' &&
    doc.partySnapshot?.contract && doc.partySnapshotHash);
  const key=String(settings.contract || '').trim();
  const matches=contracts.filter(doc=>!key || [String(doc.id),String(doc.partySnapshot.contract.number)].includes(key));
  if(contracts.length && (matches.length!==1 || !validKsScope(matches[0].partySnapshot,project))) {
    return warn('Уточните номер или идентификатор одной подписанной версии договора объекта.');
  }
  const form=ksHeader(kind,project,context,settings,start,end,selection.today,matches[0]?.partySnapshot);
  let html='<section class="signed-statement">'+form.html
    +'<p>Основание — подтверждённые объёмы по подписанным актам и расценки сметы заказчика с согласованными изменениями.</p>';
  if (excludedEntries.size) html += warn('Не включены работы без связи со сметой: №' + [...excludedEntries].join(', №') + '.');
  if(!detailed) html+='<p>Предварительный расчёт по работам. Для оформления КС-3 подтвердите КС-2.</p>';
  let total=0,number=0;
  for(const [key,label] of sections) {
    if(!data[key].length) continue;
    let subtotal=0;
    if(detailed) html+='<h3>'+label+'</h3><table><tr><th>№ п/п</th><th>№ по смете</th><th>Наименование работ</th><th>Номер единичной расценки</th><th>Ед. изм.</th><th>Количество</th><th>Цена за единицу, руб.</th><th>Стоимость, руб.</th></tr>';
    for(const row of data[key]) {
      const cents=paymentKopecks(row.total);
      if(!cents || !Number.isSafeInteger(total+cents) || !row.description) return warn('Проверьте наименование и цену работы в смете заказчика.');
      subtotal+=cents;
      total+=cents;
      if(detailed) html+='<tr><td>'+(++number)+'</td><td>'+docEsc(row.estimatePosition)+'</td><td>'+text(row.description)+'</td><td>'+docEsc(row.rateCode)+'</td><td>'+text(actUnit(row.unit))+'</td><td>'+actQuantity(row.quantity)+'</td><td>'+formatRub(row.pricePerUnit)+'</td><td>'+formatRub(row.total)+'</td></tr>';
    }
    if(detailed) html+='</table><table><tr><td>Итого по разделу</td><td>'+formatRub(subtotal/100)+'</td></tr></table>';
  }
  if(!total) return warn('Нет выполненных работ для расчёта по смете заказчика.');
  if(!detailed) html+=ks3Table(project.name,[cumulative,cumulative-priorYears,total]);
  return html+ksTotals(total,settings.vatRate)+form.signatures+'</section>';
}
