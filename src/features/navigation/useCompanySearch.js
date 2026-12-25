import {useEffect,useState} from 'react';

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
  const identity = row => [row.recordType || row.page, row.id || '', row.version || '', row.title, row.subtitle].join('|');
  return {rows:combined.filter((r,i)=>combined.findIndex(t=>identity(t)===identity(r))===i),
    status:current?.failed?'Не удалось выполнить поиск по компании':key&&!current?'Ищем…':'Ничего не найдено'};
}
