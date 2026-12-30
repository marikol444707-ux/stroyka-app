import {useEffect,useState} from 'react';
import {positiveStoredId} from '../estimates/projectEstimateOwnership';

export default function useCompanySearch(API,user,context,query,enabled,local) {
  const [answer,setAnswer]=useState(null);
  const company=context?.mode==='company' && context.selectedCompanyId;
  const term=String(query || '').trim();
  const key=enabled && term.length>=2 && company && user?.id ?
    JSON.stringify([company,user.id,context.selectedCompany?.role || user.role,term]) : '';
  useEffect(()=>{
    if (!key) return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try {
        const res=await fetch(API+'/users/search?q='+encodeURIComponent(term),{signal:controller.signal,
          headers:{'X-Company-Id':String(company),'X-Company-Mode':'company'}});
        if (!res.ok) throw new Error();
        const items=await res.json();
        if(!controller.signal.aborted && Array.isArray(items)) setAnswer({key,items});
      } catch { if(!controller.signal.aborted) setAnswer({key,items:[],failed:true}); }
    },250);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[API,key,company,term]);
  const current=key && answer?.key===key ? answer : null;
  const combined=[...local,...(current?.items || [])];
  const isAct = row => row.page === 'accounting' && row.recordType === 'interim_act';
  const identity = row => {
    if (isAct(row)) {
      const owner = positiveStoredId(row.companyId);
      const id = positiveStoredId(row.id);
      return owner && id ? JSON.stringify(['interim_act', owner, id]) : row;
    }
    // The same project has the customer locally and "Объект" on the server.
    if (row.page === 'projects' && row.recordType === 'project') {
      const owner = positiveStoredId(row.companyId ?? row.company_id);
      const id = positiveStoredId(row.id);
      const target = positiveStoredId(row.projectId ?? row.project_id ?? row.id);
      if (!owner || !id || target !== id) return row;
      return JSON.stringify(['project', owner, id]);
    }
    // Local stock includes the quantity, server hits only the project name.
    if (row.recordType === 'material' && row.page === 'warehouse') {
      const owner = positiveStoredId(row.companyId ?? row.company_id);
      const id = positiveStoredId(row.id);
      if (owner && id) return JSON.stringify(['material', owner, id]);
    }
    // The server can add a counterparty or a different title to the same
    // registry entry. Contract hits there have no project ID.
    if (row.page === 'projects' && ['document', 'contract', 'brigade_contract'].includes(row.recordType)) {
      const owner = positiveStoredId(row.companyId ?? row.company_id);
      const id = positiveStoredId(row.id);
      const project = row.recordType === 'document' ? positiveStoredId(row.projectId ?? row.project_id) : null;
      if (owner && id && (row.recordType !== 'document' || project)) {
        return JSON.stringify([row.recordType, owner, id, project, String(row.version ?? '')]);
      }
    }
    return [row.recordType || row.page, row.id || '', row.version || '', row.title, row.subtitle].join('|');
  };
  const matches = new Map();
  for (const row of combined) {
    const token = identity(row);
    const first = matches.get(token);
    if (!first) {
      matches.set(token, row);
    } else if (isAct(row) && typeof row.subtitle === 'string' && row.subtitle.trim()) {
      // The company hit adds the performer. Keep the local position and navigation target.
      matches.set(token, {...first, subtitle:row.subtitle});
    }
  }
  const rows = Array.from(matches.values());
  return {rows,
    status:current?.failed?'Не удалось выполнить поиск по компании':key&&!current?'Ищем…':'Ничего не найдено'};
}
