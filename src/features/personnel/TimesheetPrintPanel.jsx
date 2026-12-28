import React from 'react';
import { buildTimesheetDraft } from '../../utils/print/timesheetDraft';

export default function TimesheetPrintPanel({ API, companyContext, currentUser, month, showPreview, button }) {
  const companyId=Number(companyContext?.selectedCompanyId);
  const role=companyContext?.selectedCompany?.role;
  // Only the company-wide finance/management view can export a full monthly roster.
  const allowed=companyContext?.mode==='company' && Number.isSafeInteger(companyId) && companyId>0
    && ['директор','бухгалтер'].includes(role) && Number(currentUser?.id)>0 && /^\d{4}-\d{2}$/.test(month);
  const scope=[companyId,companyContext?.mode,role,currentUser?.id,month].join('/');
  const pending=React.useRef(null);
  const [busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState(false);
  React.useLayoutEffect(()=>{
    setBusy(false);setError(false);
    return ()=>{pending.current?.abort();pending.current=null;};
  },[scope]);
  if (!allowed) return <p>Печать табеля доступна директору и бухгалтеру после выбора одной компании.</p>;
  const print=async form=>{
    if(pending.current) return;
    const controller=new AbortController();
    pending.current=controller;setBusy(true);setError(false);
    try {
      const read=async path=>{
        const res=await fetch(API+path,{headers:{'X-Company-Mode':'company','X-Company-Id':String(companyId)},
          signal:controller.signal,cache:'no-store'});
        if(!res.ok) throw new Error('read unavailable');
        return res.json();
      };
      const [profile,staff,marks]=await Promise.all([read('/company-requisites'),read('/staff'),read('/timesheet?month='+encodeURIComponent(month))]);
      if(controller.signal.aborted || pending.current!==controller) return;
      const html=buildTimesheetDraft({form,companyId,month,profile,staff,marks});
      showPreview(html,form+' — табель · '+month);
    } catch {
      if(!controller.signal.aborted && pending.current===controller) setError(true);
    } finally {
      if(pending.current===controller){pending.current=null;setBusy(false);}
    }
  };
  return <section aria-label="Печать табеля" style={{marginBottom:12}}>
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
      {['Т-12','Т-13'].map(form=><button type="button" key={form} style={button} disabled={busy} onClick={()=>print(form)}>Черновик {form}</button>)}
    </div>
    {busy && <p role="status">Загружаем данные табеля…</p>}
    {error && <p role="alert">Табель не сформирован. Не удалось подтвердить реквизиты, состав сотрудников или отметки выбранной компании за месяц.</p>}
  </section>;
}
