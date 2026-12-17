import React,{useEffect,useRef,useState} from 'react';

async function renderFiles(doc, files, urls, stopped) {
  const add = (parent,tag,value) => {
    const node=doc.createElement(tag);
    if (value!==undefined) node.textContent=value;
    parent.appendChild(node);
    return node;
  };
  add(doc.head,'style',`
    @page{size:A4;margin:9mm}
    body{margin:0;color:#111;background:white;font:12px Arial,sans-serif}
    section+section,canvas+canvas{break-before:page}
    img,canvas{object-fit:contain;display:block;width:100%;max-height:275mm;break-inside:avoid}
    table{border-collapse:collapse;width:100%;table-layout:fixed}
    tr{break-inside:avoid}td{border:1px solid #999;padding:3px;white-space:pre-wrap;overflow-wrap:anywhere}
    @media screen{section{margin:12px}canvas,img{height:auto;max-height:none;margin-bottom:8px}}
  `);
  let pages=0;
  const downloads=files.map(file=>{
    const data=Uint8Array.from(atob(file.content),c=>c.charCodeAt(0));
    const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
    urls.push(url);
    return {...file,url,data};
  });
  for (const {name,rows,data} of downloads) {
    if (stopped()) return;
    const block=add(doc.body,'section');
    if (rows?.length) {
      add(block,'h3',name+' · текст и значения без исходного оформления');
      const table=add(block,'table');
      const columns=rows.reduce((n,row)=>Math.max(n,row.length),1);
      for (const row of rows) {
        const tr=add(table,'tr');
        for (const value of row) add(tr,'td',value);
        if (row.length===1) tr.firstChild.colSpan=columns;
      }
    } else if (/\.pdf$/i.test(name)) {
      const {loadPdfDocument}=await import('../features/uploads/loadPdfDocument');
      const task=await loadPdfDocument(data);
      try {
        const pdf=await task.promise;
        pages+=pdf.numPages;
        if (pages>40) throw new Error('В пакете больше 40 страниц PDF. Сохраните оригиналы для печати.');
        for (let n=1;n<=pdf.numPages;n++) {
          if (stopped()) return;
          const page=await pdf.getPage(n);
          const base=page.getViewport({scale:1});
          const viewport=page.getViewport({scale:1440/Math.max(base.width,base.height)});
          const canvas=add(block,'canvas');
          canvas.width=Math.ceil(viewport.width);
          canvas.height=Math.ceil(viewport.height);
          await page.render({canvasContext:canvas.getContext('2d'),viewport,intent:'print'}).promise;
          page.cleanup();
        }
      } finally {await task.destroy();}
    } else {
      const img=add(block,'img');
      img.src=URL.createObjectURL(new Blob([data],{type:/\.png$/i.test(name)?'image/png':'image/jpeg'}));
      urls.push(img.src);
      await img.decode();
    }
  }
}

export default function OriginalPrintPreview({files,onClose}) {
  const frame=useRef();
  const [ready,setReady]=useState(false);
  const [links,setLinks]=useState([]);
  const [error,setError]=useState('');
  useEffect(()=>{
    let stopped=false;
    const urls=[];
    const doc=frame.current.contentDocument;
    doc.body.replaceChildren();
    renderFiles(doc,files,urls,()=>stopped).then(()=>{
      if (!stopped) setReady(true);
    }).catch(()=>{
      if (!stopped) setError('Пакет выдан, но не все страницы отобразились. Сохраните оригиналы и распечатайте их отдельно.');
    });
    setLinks(files.map((file,index)=>({name:file.name,url:urls[index]})));
    return ()=>{stopped=true;urls.forEach(url=>URL.revokeObjectURL(url));};
  },[files]);
  return <section aria-label="Пакет печати">
    <p>Выдано оригиналов — {files.length}. После закрытия для новой выдачи потребуется согласование.</p>
    {files.some(f=>f.rows?.length>0) && <p>Word и Excel печатаются как текст и таблицы без рисунков, оформления и пересчёта формул. Для точной копии сохраните оригинал.</p>}
    <p>Сохранить выданные оригиналы</p>
    {links.map(({name,url})=><a key={url} href={url} download={name} style={{display:'block',overflowWrap:'anywhere'}}>{name}</a>)}
    {error && <p role="alert">{error}</p>}
    <iframe ref={frame} title="Предпросмотр пакета" sandbox="allow-same-origin allow-modals"
      style={{width:'100%',height:'50vh',background:'white',display:error?'none':'block',border:0,margin:'12px 0'}}/>
    <button type="button" disabled={!ready} onClick={()=>frame.current.contentWindow.print()}>Печать пакета</button>{' '}
    <button type="button" onClick={onClose}>Закрыть пакет</button>
  </section>;
}
