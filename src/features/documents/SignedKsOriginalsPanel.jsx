import React from 'react';
import {API} from '../../api';
import {formatRub} from '../../utils/formatMoney';
import {PREVIEW_INVALIDATED} from '../../hooks/usePreviewInvalidation';
import {signedKsOriginals} from './signedKsOriginals';

export default function SignedKsOriginalsPanel({companyId,project,kind,card,button,fileSrc,onClose}) {
  const [attempt,setAttempt]=React.useState(0);
  const [state,setState]=React.useState({loading:true});
  const projectId=Number(project.id),company=Number(companyId),projectName=project.name;
  React.useEffect(()=>{
    const controller=new AbortController();
    const invalidate=()=>{controller.abort();setState({error:true});};
    window.addEventListener(PREVIEW_INVALIDATED,invalidate);
    setState({loading:true});
    (async()=>{
      try {
        const response=await fetch(API+'/project-documents?'+new URLSearchParams({project_name:projectName}),{
          headers:{'X-Company-Mode':'company','X-Company-Id':String(company)},cache:'no-store',signal:controller.signal,
        });
        if(!response.ok) throw new Error('documents');
        const documents=await response.json();
        if(!controller.signal.aborted) setState({data:signedKsOriginals(company,project,kind,documents)});
      }catch{if(!controller.signal.aborted) setState({error:true});}
    })();
    return()=>{controller.abort();window.removeEventListener(PREVIEW_INVALIDATED,invalidate);};
    // The parent keys this panel by company, project, role, user and kind.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[company,projectId,projectName,kind,attempt]);
  return <section aria-label={'Подписанные '+kind} style={{...card,marginTop:12,padding:12,overflowWrap:'anywhere'}}>
    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
      <b>Подписанные {kind}</b><button type="button" style={button} onClick={onClose}>Закрыть список</button>
    </div>
    <p>Оригиналы, подтверждённые директором. Откройте сохранённый файл для печати или скачивания.</p>
    {state.loading&&<p role="status">Загружаем документы…</p>}
    {state.error&&<><p role="alert">Не удалось проверить документы. Обновите список для выбранного объекта.</p>
      <button type="button" style={button} onClick={()=>setAttempt(a=>a+1)}>Обновить список</button></>}
    {state.data&&<>
      {state.data.unresolved>0&&<p role="alert">Подписанных записей без проверенного оригинала: {state.data.unresolved}. Сверьте их в реестре документов.</p>}
      {state.data.rows.length===0&&<p>Нет подтверждённых {kind} с сохранённым оригиналом в выбранном объекте.</p>}
      {state.data.rows.map(row=><article key={row.id} style={{padding:'10px 0',borderBottom:'1px solid #94a3b8'}}>
        <div><b>{kind} № {row.number||row.id}</b>{row.archived?' · Архив':''}</div>
        <p>{[row.date,'Договор № '+(row.contractNumber||row.contractId),formatRub(row.amount)].filter(Boolean).join(' · ')}</p>
        <a style={{...button,display:'inline-flex',minHeight:36,alignItems:'center',textDecoration:'none'}}
          href={fileSrc(row.fileUrl)} target="_blank" rel="noopener noreferrer">Открыть оригинал {kind} № {row.number||row.id}</a>
      </article>)}
      <button type="button" style={{...button,marginTop:8}} onClick={()=>setAttempt(a=>a+1)}>Обновить список</button>
    </>}
  </section>;
}
