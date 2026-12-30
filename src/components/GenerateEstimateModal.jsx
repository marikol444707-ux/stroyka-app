import React from 'react';
import EstimateLinesPreview from './EstimateLinesPreview';
import {readEstimateFile,companyHeaders} from '../features/estimates/documentImport';
import {readEstimateMutationResponse} from '../features/estimates/estimateSaveClient';
import {estimateProjectScope} from '../features/estimates/estimateProjectScope';
import { X } from 'lucide-react';
import { resolveEstimatePackage } from '../utils/estimatePackage';

export default function GenerateEstimateModal({
  companyId,
  showGenerateEstimate,
  setShowGenerateEstimate,
  generating,
  setGenerating,
  C,
  card,
  inp,
  btnO,
  btnG,
  generateForm,
  setGenerateForm,
  projects,
  pricelists,
  estimatePackages,
  nextEstimateVersionFor,
  API,
  enrichEstimateMeasurementBasis,
  setEstimatesList,
  setSelectedEstimate,
}) {
  const mounted = React.useRef(false);
  const [source,setSource]=React.useState(null);
  const [preview,setPreview]=React.useState(null);
  const [reading,setReading]=React.useState(false);
  const pending=React.useRef(false);
  React.useEffect(()=>{
    setSource(null);
    setPreview(null);
  },[companyId,generateForm?.projectId,showGenerateEstimate]);
  React.useEffect(()=>{
    mounted.current = true;
    return ()=>{ mounted.current = false; };
  },[]);
  if (!showGenerateEstimate) return null;
  const scope=estimateProjectScope(projects);
  const closed=scope.isClosed(generateForm);

  const busy=reading || generating;
  const ready=source!==null ? !!(generateForm.projectId && source.trim()) : !!generateForm.description.trim();
  const upload=async event=>{
    const file=event.target.files[0];
    event.target.value='';
    if (!file || pending.current) return;
    setSource('');
    setReading(true);
    pending.current=true;
    try {
      const result=await readEstimateFile(API,companyId,file,'source');
      if (mounted.current) setSource(result.text);
    } catch (e) {
      if (mounted.current) alert(e.message);
    } finally {
      pending.current=false;
      setReading(false);
    }
  };

  const generate = async () => {
    if(closed || busy || pending.current || !ready) return;
    pending.current=true;
    setGenerating(true);
    try{
      const genVersion=generateForm.version||nextEstimateVersionFor(generateForm);
      const headers={'Content-Type':'application/json',...companyHeaders(companyId)};
      let data;
      if (preview) {
        const {name,projectId,projectName,smetaType,workPackage,version,sections}=preview;
        const draft={name,projectId,projectName,smetaType,workPackage,version,sections,companyId:preview.companyId,status:'Черновик'};
        const saved=await readEstimateMutationResponse(await fetch(API+'/estimates',
          {method:'POST',headers,body:JSON.stringify(draft)}));
        if (!mounted.current) return;
        data={...draft,...saved};
      } else {
        const payload={...generateForm,status:'Черновик',version:genVersion};
        if (source!==null) Object.assign(payload,{sourceText:source,companyId});
        const res=await fetch(API+'/ai-generate-estimate',{method:'POST',headers,body:JSON.stringify(payload)});
        data=await res.json();
        if(!mounted.current) return;
        if(!res.ok||!data.ok){alert('ИИ не справился: '+(data.detail||'попробуйте ещё раз с более детальным описанием'));return;}
        if (source!==null) {
          if (!data.previewOnly || data.id || data.status!=='Черновик' || !data.sections?.length ||
              Number(data.projectId)!==Number(generateForm.projectId) || !data.companyId ||
              (companyId && Number(data.companyId)!==Number(companyId))) {
            throw new Error('Не удалось подтвердить предпросмотр для выбранного объекта.');
          }
          setPreview(data);
          return;
        }
      }
      if(data.status!=='Черновик' || !data.id || data.affectedEstimates?.length) {
        alert('Сервер не подтвердил создание отдельного черновика. Обновите список смет.');
        return;
      }
      const est={id:data.id,companyId:data.companyId,ownEstimate:true,revision:data.revision,name:data.name,projectId:data.projectId||'',projectName:data.projectName||'',version:data.version||genVersion,smetaType:data.smetaType||generateForm.smetaType||'Заказчик',workPackage:data.workPackage||generateForm.workPackage||'Основная',status:'Черновик',sections:enrichEstimateMeasurementBasis(data.sections||[])};
      setEstimatesList(previous=>[...(previous || []).filter(row=>row.id!==est.id),est]);
      setSelectedEstimate(est);
      setShowGenerateEstimate(false);
      alert('Черновик создан. Проверьте цены, единицы и объёмы до активации. Действующая смета не изменилась.');
    }catch(e){if (mounted.current) alert('Ошибка: '+e.message);}
    finally {pending.current=false;setGenerating(false);}
  };

  return (
    <div onClick={()=>!busy&&setShowGenerateEstimate(false)} style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',zIndex:650,display:'flex',alignItems:'center',justifyContent:'center'}}>
      <div onClick={e=>e.stopPropagation()} className='mobile-modal' style={{...card,padding:'22px',width:'520px',margin:'20px',maxHeight:'90vh',overflowY:'auto'}}>
        <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'4px'}}>
          <span style={{fontSize:'22px'}}>🤖</span>
          <b style={{color:C.text,fontSize:'15px'}}>Сгенерировать смету через ИИ</b>
        </div>
        <p style={{color:C.textSec,fontSize:'12px',margin:'0 0 14px'}}>ИИ создаст отдельный черновик. Действующая смета сохранится. Перед активацией проверьте цены, единицы и объёмы.</p>
        <fieldset disabled={busy || !!preview} style={{border:0,padding:0,margin:0,minWidth:0}}>
        <div className="mobile-two-cols" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'10px'}}>
          <select aria-label="Проект" value={closed?'':generateForm.projectId} onChange={e=>{const p=scope.currentProjects.find(pr=>pr.id===Number(e.target.value));const next={...generateForm,projectId:e.target.value,projectName:p?p.name:'',pricelistId:p&&p.pricelistId?String(p.pricelistId):generateForm.pricelistId,name:p?'Смета — '+p.name:generateForm.name};setGenerateForm({...next,version:nextEstimateVersionFor(next)});}} style={{...inp,marginBottom:0}}>
            <option value=''>Без привязки к проекту</option>
            {scope.currentProjects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select aria-label="Прайс-лист" value={generateForm.pricelistId} onChange={e=>setGenerateForm({...generateForm,pricelistId:e.target.value})} style={{...inp,marginBottom:0}}>
            <option value=''>Без прайс-листа</option>
            {pricelists.map(pl=><option key={pl.id} value={pl.id}>📋 {pl.name}</option>)}
          </select>
          <input
            placeholder='Название сметы'
            value={generateForm.name}
            onChange={e=>{
              const next = {
                ...generateForm,
                name: e.target.value,
                workPackage: resolveEstimatePackage(generateForm.workPackage, e.target.value, generateForm.description),
              };
              setGenerateForm({...next,version:nextEstimateVersionFor(next)});
            }}
            style={{...inp,marginBottom:0}}
          />
          <input placeholder='Версия' value={generateForm.version||nextEstimateVersionFor(generateForm)} onChange={e=>setGenerateForm({...generateForm,version:e.target.value})} style={{...inp,marginBottom:0}}/>
          <input placeholder='Площадь (м²)' type='number' step='any' inputMode='decimal' value={generateForm.area} onChange={e=>setGenerateForm({...generateForm,area:e.target.value})} style={{...inp,marginBottom:0}}/>
          <select aria-label="Тип сметы" value={generateForm.smetaType||'Заказчик'} onChange={e=>{const next={...generateForm,smetaType:e.target.value};setGenerateForm({...next,version:nextEstimateVersionFor(next)});}} style={{...inp,marginBottom:0}}>
            <option value="Заказчик">📋 Смета заказчика</option>
            <option value="Работы">👷 Смета работ</option>
            <option value="Материалы">📦 Смета материалов</option>
          </select>
          <select aria-label="Пакет работ" value={generateForm.workPackage||'Основная'} onChange={e=>{const next={...generateForm,workPackage:e.target.value};setGenerateForm({...next,version:nextEstimateVersionFor(next)});}} style={{...inp,marginBottom:0}}>
            {estimatePackages.map(pkg=><option key={pkg} value={pkg}>📁 {pkg}</option>)}
          </select>
        </div>
        <textarea placeholder='Опишите объект как можно подробнее: тип помещения, что нужно сделать, материалы, особенности. Например: "Квартира 3-комн 75 м² в новостройке без отделки. Стяжка, штукатурка/шпатлёвка/окраска стен, плитка в санузле и кухне, ламинат в комнатах, натяжные потолки. Установка межкомнатных дверей (4 шт), сантехника под ключ."' rows={6} value={generateForm.description} onChange={e=>setGenerateForm({...generateForm,description:e.target.value})} style={{...inp,marginBottom:'10px',resize:'vertical',fontFamily:'inherit',fontSize:'13px',lineHeight:'1.5'}}/>
        <label>Проект или ведомость в PDF с текстовым слоем
          <input type="file" accept=".pdf" disabled={closed || !generateForm.projectId} onChange={upload}/>
        </label>
        {reading && <p role="status">Читаем документ…</p>}
        {source!==null && !reading && <>
          <p>При генерации этот текст будет отправлен в ИИ. Уберите лишние сведения перед отправкой.</p>
          <textarea aria-label="Текст документа" value={source} onChange={e=>setSource(e.target.value)} rows={6} maxLength={30000} style={inp}/>
          <button type="button" onClick={()=>setSource(null)}>Убрать PDF</button>
        </>}
        </fieldset>
        {preview && <>
          <p>Предпросмотр · {preview.name}. Смета ещё не сохранена. Сверьте объёмы и предварительные цены.</p>
          <EstimateLinesPreview sections={preview.sections}/>
          <button type="button" disabled={busy} onClick={()=>setPreview(null)}>Изменить исходные данные</button>
        </>}
        <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px',justifyContent:'flex-end',marginTop:'8px'}}>
          <button onClick={()=>setShowGenerateEstimate(false)} disabled={busy} style={btnG}><X size={14}/>Отмена</button>
          {closed && <span role="alert">Объект закрыт. Выберите действующий объект.</span>}
          <button disabled={closed||busy||!ready} onClick={generate} style={{...btnO,backgroundColor:'#10b981'}}>{preview?'Сохранить черновик':generating?'⏳ ИИ думает... (15-40 сек)':source!==null?'Сформировать предпросмотр':'Создать черновик'}</button>
        </div>
        {generating&&!preview&&<p style={{color:C.textMuted,fontSize:'11px',marginTop:'10px',textAlign:'center'}}>Не закрывайте окно. ИИ собирает разделы и позиции.</p>}
      </div>
    </div>
  );
}
