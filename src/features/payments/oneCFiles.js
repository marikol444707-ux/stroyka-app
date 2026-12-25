// Draft, company-scoped file format for a matching 1C processor.
const id = n => Number.isSafeInteger(n) && n>0;
const version = hash => typeof hash==='string' && /^[a-f0-9]{64}$/.test(hash);
const validDay = s => typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s)
  && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;

export function documentPacket(documents,companyId,projectId) {
  if (!id(companyId)||!id(projectId)||!Array.isArray(documents)) throw new Error('Проверьте компанию и объект');
  const rows = documents.filter(d=>d.companyId===companyId && d.projectId===projectId && d.side==='customer'
    && d.signStatus==='Подписан' && ['Договор','Акт КС-2','Акт КС-3'].includes(d.docType)
    && id(d.id) && version(d.partySnapshotHash) && validDay(d.docDate)
    && Number.isFinite(d.amount) && d.amount>0 && Number(d.amount.toFixed(2))===d.amount);
  return {schema:'stroyka.documents.v1',companyId,projectId,currency:'RUB',documents:rows.map(d=>({
    documentId:d.id,kind:d.docType,number:d.number,date:d.docDate,amount:d.amount.toFixed(2),
    contractId:d.basisContractDocumentId || null,snapshotHash:d.partySnapshotHash,
    ks2Ids:(d.partySnapshot?.includedKs2 || []).map(item=>item.documentId),
    acceptsPayments:d.docType==='Акт КС-3'
  }))};
}

export function checkedPayments(input,packet) {
  if (input?.schema!=='stroyka.payments.v1' || input.currency!=='RUB'
      || input.companyId!==packet.companyId || input.projectId!==packet.projectId
      || !Array.isArray(input.payments) || !input.payments.length || input.payments.length>500) {
    throw new Error('Проверьте формат, компанию, объект и валюту файла. Допускается от 1 до 500 оплат.');
  }
  const ids=new Set();
  return input.payments.map((row,i)=>{
    const doc=packet.documents.find(d=>d.acceptsPayments && d.documentId===row?.documentId);
    if (!doc || row.snapshotHash!==doc.snapshotHash) throw new Error('Строка '+(i+1)+' — нет совпадения с подписанной КС-3 этой версии');
    const {amount,date,externalId}=row;
    if (typeof externalId!=='string'|| !/^[a-zA-Z0-9_.-]{1,80}$/.test(externalId) || ids.has(externalId)) {
      throw new Error('Строка '+(i+1)+' — повтор или ошибка идентификатора оплаты');
    }
    ids.add(externalId);
    if (!validDay(date) || typeof amount!=='string' || !/^(0|[1-9][0-9]{0,11})\.[0-9]{2}$/.test(amount)
        || Number(amount)<=0 || Number(amount)>Number(doc.amount)) {
      throw new Error('Строка '+(i+1)+' — проверьте дату и сумму с копейками');
    }
    return {externalId,date,amount,doc};
  });
}

export function paymentFile(rows,packet) {
  return {schema:'stroyka.payments.v1',companyId:packet.companyId,projectId:packet.projectId,
    currency:'RUB',payments:rows.map(({externalId,date,amount,doc})=>({
      externalId,date,amount,documentId:doc.documentId,snapshotHash:doc.snapshotHash
    }))};
}

const cents = amount=>Math.round(Number(amount)*100);
export function comparePayments(rows,packet,result) {
  const invalid = ()=>{throw new Error('Повторите сверку. Ответ сервера не соответствует файлу');};
  if (result?.companyId!==packet.companyId || result.projectId!==packet.projectId ||
      !Array.isArray(result.rows) || result.rows.length!==rows.length) invalid();
  const days=new Map(), sums=new Map();
  const matched=rows.map((row,i)=>{
    const item=result.rows[i];
    if (item?.externalId!==row.externalId ||
        !['posted','reversed','excess','conflict','ready','review'].includes(item.state) ||
        ![item.paid,item.credited,item.remaining].every(v=>typeof v==='string' && /^-?\d+\.\d{2}$/.test(v)) ||
        !Array.isArray(item.matches) || !item.matches.every(id)) invalid();
    const open=['ready','review'].includes(item.state);
    if (open && !version(item.preview)) invalid();
    if (['posted','reversed'].includes(item.state) && !id(item.paymentId)) invalid();
    const token=row.date+'/'+row.amount, key=row.doc.documentId;
    if (open) {
      days.set(token,(days.get(token)||0)+1);
      // Saturate once the group exceeds any allowed statement total.
      sums.set(key,Math.min(1e14,(sums.get(key)||0)+cents(row.amount)));
    }
    return {...row,check:item,open};
  });
  return matched.map(row=>{
    const {check,doc,open}=row;
    const similar=open && days.get(row.date+'/'+row.amount)>1;
    const exceeds=open && sums.get(doc.documentId)>cents(check.remaining);
    return {...row,similar,exceeds,review:check.state==='review'||similar||exceeds};
  });
}

export function reconciliationSummary(rows) {
  const summary={new:0,posted:0,skipped:0,errors:0,confirmed:0};
  for (const row of rows) {
    const state=row.check?.state || row.state;
    if (state==='ready' || state==='review') summary.new+=1;
    else if (state==='posted') {
      summary.posted+=1; summary.skipped+=1; summary.confirmed+=1;
    } else summary.errors+=1;
  }
  return summary;
}

export function reconciliationFile(rows,packet) {
  const input=paymentFile(rows,packet);
  return {...input,schema:'stroyka.reconciliation.v1',payments:input.payments.map((row,i)=>{
    const {check,similar,exceeds}=rows[i];
    const {state,paid,credited,remaining,paymentId,matchCount}=check;
    return {...row,state,paymentId:paymentId||null,paid,credited,remaining,
      possibleMatches:matchCount||0,similar,exceeds};
  })};
}
