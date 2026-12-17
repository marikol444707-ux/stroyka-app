import React, {useCallback, useEffect, useRef, useState} from 'react';
import OriginalPrintPreview from './OriginalPrintPreview';
import {API} from '../api';

async function checked(response) {
  if (response.ok) return response;
  const error = await response.json().catch(()=>({}));
  throw new Error(typeof error.detail === 'string' ? error.detail : 'Обновите список запросов');
}

function saveOriginal(response, blob, id) {
  const header = response.headers.get('content-disposition') || '';
  const encoded = header.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  let name = 'Документ-'+id;
  try { if (encoded) name = decodeURIComponent(encoded); } catch { /* use document number */ }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name.replace(/[/\\]/g,'_');
  document.body.appendChild(link);
  try { link.click(); }
  finally { link.remove(); setTimeout(()=>URL.revokeObjectURL(url),30000); }
}

const labels = {pending:'У директора на согласовании', approved:'Разрешена одна выдача',
  denied:'Директор отказал', issued:'Оригинал выдан'};

export default function ControlOriginals(props) {
  return <Originals key={props.projectId+':'+!!props.director} {...props}/>;
}

function Originals({projectId, director=false, fileSrc, docs=[]}) {
  const path = API+'/project-documents/control-originals/'+projectId;
  const [selected,select] = useState([]);
  const [files,setFiles] = useState(null);
  const [rows,setRows] = useState([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const operation = useRef(null);
  const run = useCallback(async (row,action)=>{
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    const {signal} = controller;
    setBusy(true);
    setError('');
    try {
      if (action==='print') {
        const items = row.map(({documentId,requestId,fileId,version})=>({documentId,requestId,fileId,version}));
        const response = await checked(await fetch(path+'/print',{
          method:'POST',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({items}),
        }));
        const packet = await response.json();
        if (packet.files?.length!==items.length) throw new Error('Проверьте статус выдачи пакета');
        if (!signal.aborted) {setFiles(packet.files);select([]);}
      } else if (action) {
        const {fileId, version, requestId} = row;
        const response = await checked(await fetch(path+'/'+row.documentId+'/'+action,{
          method:'POST',signal,headers:{'Content-Type':'application/json'},
          body:JSON.stringify({fileId,version,requestId}),
        }));
        if (action==='issue') {
          const blob = await response.blob();
          if (!signal.aborted) saveOriginal(response,blob,row.documentId);
        }
      }
      const list = await (await checked(await fetch(path,{signal,cache:'no-store'}))).json();
      if (!Array.isArray(list)) throw new Error('Не удалось загрузить список разрешений');
      if (!signal.aborted) {
        setRows(list);
        select(old=>old.filter(id=>list.some(r=>r.state==='approved' && r.requestId===id)));
      }
    } catch (e) {
      if (!signal.aborted) {
        setRows([]);
        setError(action==='issue' ? 'Файл мог быть выдан. Обновите статус перед новым запросом.' :
          e.message || 'Не удалось загрузить запросы');
      }
    } finally {
      if (!signal.aborted) { operation.current = null; setBusy(false); }
    }
  },[path]);
  useEffect(()=>{
    setRows([]);
    run();
    return ()=>{ operation.current?.abort(); operation.current = null; };
  },[run]);
  const shown = rows.filter(r=>docs.some(d=>String(d.id)===String(r.documentId)));
  const printable = shown.filter(r=>r.state==='approved' && selected.includes(r.requestId));
  if (files) return <OriginalPrintPreview files={files} onClose={()=>setFiles(null)}/>;
  return <section aria-label="Выдача оригиналов" style={{padding:'12px',border:'1px solid #94a3b8',borderRadius:10,marginBottom:12}}>
    <b>{director?'Запросы стройконтроля':'Оригиналы документов'}</b>
    <p>На каждое скачивание оригинала с ценами или без отметки о ценах нужно разрешение директора.</p>
    <button type="button" disabled={busy} onClick={()=>run()}>Обновить статус</button>
    {!director && shown.some(r=>r.state==='approved') && <div>
      <p>До 10 оригиналов, 16 МБ и 40 страниц PDF. Подготовка пакета использует разовое разрешение на каждый выбранный файл. Word и Excel печатаются без исходного оформления.</p>
      <button type="button" disabled={busy || !printable.length} onClick={()=>run(printable,'print')}>Подготовить к печати ({printable.length})</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    {!error && !busy && shown.length===0 && <p>{director?'Ожидающих запросов нет.':'Нет защищённых оригиналов для выдачи. Обратитесь к директору.'}</p>}
    {shown.map(row=>{
      const {documentId,requestId,docType,number,state,fileId} = row;
      const link = '/tenant-files/'+fileId+'/content';
      return <div key={documentId+':'+requestId} style={{marginTop:12,borderTop:'1px solid #94a3b8',paddingTop:8,overflowWrap:'anywhere'}}>
        <strong>{docType} {number && '№ '+number}</strong>
        {director && <p>{row.requester} · сотрудник №{row.requesterId} · запрос №{requestId}</p>}
        <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginTop:6}}>
          {director ? <>
            <a href={fileSrc ? fileSrc(link) : link} target="_blank" rel="noreferrer">Проверить оригинал</a>
            <button type="button" disabled={busy} onClick={()=>run(row,'approve')}>Разрешить один раз</button>
            <button type="button" disabled={busy} onClick={()=>run(row,'deny')}>Отказать</button>
          </> : <>
            <span>{labels[state]}</span>
            {state==='approved' && <label><input type="checkbox" checked={selected.includes(requestId)}
              disabled={busy || (selected.length>=10 && !selected.includes(requestId))}
              onChange={e=>select(e.target.checked?[...selected,requestId]:selected.filter(id=>id!==requestId))}/>
              В пакет печати</label>}
            {state!=='pending' && <button type="button" disabled={busy} onClick={()=>run(row,state==='approved'?'issue':'request')}>
              {state==='approved'?'Скачать один раз':'Запросить у директора'}
            </button>}
          </>}
        </div>
      </div>;
    })}
  </section>;
}
