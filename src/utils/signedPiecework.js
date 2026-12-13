import {actRemaining} from './actSettlement';
import {paymentKopecks} from './paymentMoney';
import {roundKopecks} from './formatMoney';

const statuses=new Set(['Подписан','Оплачен','Частично оплачен','Оплачен частично']);
export const signedAct = act => statuses.has(act.status);
export const contractorRole = row => ['бригадир','субподрядчик','мастер']
  .includes(String(row.accessRole || row.role || '').trim().toLowerCase());

function journalIds(act) {
  let ids=act.workJournalIds;
  if (typeof ids==='string') {
    try {ids=JSON.parse(ids);} catch {return [];}
  }
  return Array.isArray(ids) ? ids.map(Number).filter(id=>Number.isSafeInteger(id) && id>0) : [];
}

// This is a read projection. Signed acts already have their own settlement
// ledger, so their amounts must never be sent to the salary payment endpoint.
export function signedPiecework(company,staff=[],acts=[],piecework=[],month='') {
  const scope=Number(company);
  const people=new Set(staff.filter(p=>Number(p.companyId)===scope).map(p=>Number(p.id)));
  const covered=new Set(), seen=new Set(), rows=[], review=[];
  const own=a=>scope>0 && Number(a.companyId)===scope;
  const signed=acts.filter(a=>own(a) && signedAct(a));
  const noLinks=[];
  for(const a of signed) {
    const id=Number(a.id),staffId=Number(a.masterId);
    const ids=journalIds(a);
    ids.forEach(key=>covered.add(key));
    if (!ids.length) noLinks.push(a);
    if (seen.has(id)) continue;
    seen.add(id);
    const end=String(a.periodEnd||'').slice(0,10);
    if (month && end && end.slice(0,7)!==month) continue;
    const cents=paymentKopecks(a.totalAmount);
    if (!people.has(staffId) || !(staffId>0) || !(id>0) || cents===null || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
      review.push(a.id);
      continue;
    }
    rows.push({staffId,id:'act-'+id,actId:id,date:end,total:cents/100,remaining:roundKopecks(actRemaining(a)),
      description:'Акт № '+id,project:a.project,quantity:1,unit:'акт',pricePerUnit:cents/100});
  }
  const journal=piecework.filter(p=>{
    if (p.companyId!=null && !own(p)) return false;
    if (month && String(p.date||'').slice(0,7)!==month) return false;
    if (covered.has(Number(p.workJournalId))) return false;
    // Historical acts can lack links. Flag overlaps for review instead of
    // adding the same amount a second time or matching employee names.
    const overlap=noLinks.find(a=>Number(a.masterId)===Number(p.staffId) && a.project===p.project &&
      a.periodStart && a.periodEnd && p.date>=a.periodStart && p.date<=a.periodEnd);
    if (overlap) review.push(overlap.id);
    return !overlap;
  });
  return {rows,journal,review:[...new Set(review)]};
}
