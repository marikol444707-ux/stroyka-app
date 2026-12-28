import {API} from '../../api';
import {journalScopeKey} from '../../hooks/useJournalMutation';
import {PREVIEW_INVALIDATED} from '../../hooks/usePreviewInvalidation';
import {signedStatement} from '../../utils/print/signedStatements';
import {estimateKind} from '../../utils/estimateUtils';
import {customerProjectRecord} from '../customer-cabinet/projectSelection';

export const canPrepareStatement = role => ['директор','бухгалтер','сметчик'].includes(role);
let pending;

// Never build a client statement from the paged screen journal or a summary.
// Keep the request scope fixed until the preview has been opened.
async function statementSources(project, basis, signal, role) {
  const companyId=Number(project.companyId ?? project.company_id);
  const headers={'X-Company-Id':String(companyId),'X-Company-Mode':'company'};
  const read=async path=>{
    const r=await fetch(API+path,{headers,signal,cache:'no-store'});
    if(!r.ok) throw new Error('load');
    const rows=await r.json();
    if(!Array.isArray(rows)) throw new Error('rows');
    return rows;
  };
  const active=row=>customerProjectRecord(row,project) && row.status==='Активная'
    && !row.isTemplate && estimateKind(row)==='Заказчик';
  const estimates=async()=>{
    const summaries=(await read('/estimates?summary=true')).filter(active);
    const details=[];
    for(let i=0;i<summaries.length;i+=50){
      const batch=summaries.slice(i,i+50);
      if(batch.some(row=>!Number.isSafeInteger(Number(row.id)) || Number(row.id)<=0)) throw new Error('id');
      const scope=role==='бухгалтер'?'&statement_project_id='+Number(project.id):'';
      const rows=await read('/estimates?summary=false&ids='+batch.map(row=>Number(row.id)).join(',')+scope);
      const matches=new Map(rows.map(row=>[Number(row.id),row]));
      if(matches.size!==batch.length || rows.length!==batch.length || batch.some(summary=>{
        const row=matches.get(Number(summary.id));
        return !row || !active(row) || !row.sectionsLoaded || row.revision!==summary.revision;
      })) throw new Error('revision');
      details.push(...rows);
    }
    return details;
  };
  const customer=basis==='customer';
  const [interimActs,workJournal,customerEstimates,offers,projectDocuments]=await Promise.all([
    read('/interim-acts?statement_project_id='+Number(project.id)),
    read('/work-journal?project_id='+Number(project.id)),
    customer?estimates():[], customer?read('/unexpected-works'):[],
    customer?read('/project-documents'):[],
  ]);
  return {basis,interimActs,workJournal,customerEstimates,offers,
    projectDocuments:(projectDocuments||[]).filter(row=>customerProjectRecord(row,project))};
}

export function createStatementPreview({user,companyContext,companyRequisites,companyName,projects,showPreview}) {
  return async (kind,project,settings={},basis='customer')=>{
    const selected=companyContext?.selectedCompany;
    const company=Number(companyContext?.selectedCompanyId ?? selected?.id);
    const title=(basis==='performer'?'Внутренний расчёт':kind+' для заказчика')+' — '+project.name;
    pending?.abort();
    if(!canPrepareStatement(selected?.role || user?.role) || companyContext?.mode!=='company'
      || !Number.isSafeInteger(company) || company<=0 || company!==Number(project.companyId ?? project.company_id)
      || (selected?.id && Number(selected.id)!==company)
      || !Number.isSafeInteger(Number(project.id)) || Number(project.id)<=0
      || !['КС-2','КС-3'].includes(kind) || !['customer','performer'].includes(basis)) {
      return showPreview('<p role="alert">Проверьте выбранную компанию и права на формирование документа.</p>',title);
    }
    const scope=journalScopeKey();
    const controller=new AbortController();
    pending=controller;
    const invalidate=()=>controller.abort();
    const timer=setTimeout(()=>controller.abort(),30000);
    let invalid=false;
    const cancel=()=>{invalid=true;invalidate();};
    window.addEventListener(PREVIEW_INVALIDATED,cancel);
    const current=()=>!invalid && pending===controller && journalScopeKey()===scope;
    try {
      const data=await statementSources(project,basis,controller.signal,selected?.role || user?.role);
      if(current() && !controller.signal.aborted) showPreview(signedStatement(kind,project,{
        ...data,companyName,companyRequisites,projects
      },settings),title);
    } catch {
      if(current()) showPreview('<p role="alert">Не удалось сверить акты, журнал и смету. Обновите данные и повторите формирование.</p>',title);
    } finally {
      clearTimeout(timer);
      window.removeEventListener(PREVIEW_INVALIDATED,cancel);
      controller.abort();
      if(pending===controller) pending=null;
    }
  };
}
