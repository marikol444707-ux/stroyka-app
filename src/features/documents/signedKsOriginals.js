import {positiveId,customerProjectRecord} from '../customer-cabinet/projectSelection';

const sameId=(a,b)=>positiveId(a)!==null&&positiveId(a)===positiveId(b);
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/i.test(value);
const amount=value=>typeof value==='string'||typeof value==='number'
  ? (/^\d{1,12}(?:\.\d{1,2})?$/.test(String(value)) ? Number(value) : null) : null;

// The server supplies the frozen metadata and protects the file itself.
// No new amount, party, contract or act allocation is calculated here.
export function signedKsOriginals(companyId,project,kind,documents) {
  if(!sameId(companyId,project?.companyId??project?.company_id)
    ||!positiveId(project?.id)||!['КС-2','КС-3'].includes(kind)||!Array.isArray(documents)) {
    throw new Error('scope');
  }
  const docType='Акт '+kind;
  const candidates=documents.filter(row=>customerProjectRecord(row,project)
    &&row.side==='customer'&&row.docType===docType&&row.signStatus==='Подписан');
  const counts=new Map();
  candidates.forEach(row=>counts.set(positiveId(row.id),(counts.get(positiveId(row.id))||0)+1));
  const rows=[];
  let unresolved=0;
  for(const row of candidates) {
    const s=row.partySnapshot,d=s?.document,c=s?.contractBasis,source=s?.source;
    const fileId=positiveId(source?.fileId),documentId=positiveId(row.id);
    const rawAmount=amount(d?.amount);
    if(!documentId||counts.get(documentId)!==1||!hash(row.partySnapshotHash)
      ||s?.documentKind!=='customerWorkAct'||s.bothSignaturesVerified!==true||s.frozenBy?.role!=='директор'
      ||!positiveId(s.frozenBy?.userId)||!sameId(s.executor?.companyId,companyId)
      ||!sameId(s.project?.id,project.id)||!sameId(s.customer?.clientId,row.customerClientId)
      ||!sameId(d?.id,documentId)||d.documentType!==docType
      ||!sameId(c?.documentId,row.basisContractDocumentId)||!hash(c.partySnapshotHash)
      ||rawAmount===null||rawAmount<=0||rawAmount!==amount(row.amount)
      ||(kind==='КС-3'&&(!Array.isArray(s.includedKs2)||!s.includedKs2.length))
      ||!fileId||source.fileUrl!=='/tenant-files/'+fileId+'/content'||row.scanUrl!==source.fileUrl) {
      unresolved++;continue;
    }
    rows.push({id:documentId,number:String(d.number||''),date:String(d.date||''),
      contractNumber:String(c.number||''),contractId:positiveId(c.documentId),amount:rawAmount,
      fileUrl:source.fileUrl,archived:Boolean(row.archivedAt)});
  }
  return {rows:rows.sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id),unresolved};
}
