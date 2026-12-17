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

export async function paymentBody(row,packet,projectName) {
  const {companyId,projectId}=packet;
  const {externalId,amount,date,doc}=row;
  const bytes=new TextEncoder().encode('stroyka:1c:v1:'+companyId+':'+externalId);
  const hash=new Uint8Array(await window.crypto.subtle.digest('SHA-256',bytes)).slice(0,16);
  hash[6]=(hash[6]&15)|128;
  hash[8]=(hash[8]&63)|128;
  const hex=Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('');
  return {companyId,projectId,projectName,date,amount:Number(amount),note:'1С · '+externalId,
    customerActDocumentId:doc.documentId,customerActSnapshotHash:doc.snapshotHash,
    customerActPaymentKey:[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')};
}
