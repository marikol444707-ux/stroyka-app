import React from 'react';
import SubmitButton from '../../components/common/SubmitButton';
import { WEATHER_CONDITIONS } from '../../constants/catalogs';
import { createWeatherForm } from '../project-operations/projectOperationInitialForms';
import { weatherRowsForProject } from '../weather/projectWeather';

export default function ProjectWeatherTab(props) {
  const {project, scopeKey, canWrite} = props;
  return <WeatherObservation key={[scopeKey,project.companyId??project.company_id,project.id,Boolean(canWrite)].join('/')} {...props}/>;
}

function WeatherObservation({C, card, project, weatherLog, canWrite=false, saveWeather, inp, btnO, btnG}) {
  const [showForm,setShowForm]=React.useState(false);
  const [draft,setDraft]=React.useState(createWeatherForm);
  const [error,setError]=React.useState('');
  const rows=weatherRowsForProject(weatherLog,project)
    .slice().sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  const update=(key,value)=>setDraft(prev=>({...prev,[key]:value}));
  const submit=async()=>{
    setError('');
    if (!draft.date) {setError('Укажите дату наблюдения.');return;}
    if (!canWrite || typeof saveWeather!=='function') return;
    const saved=await saveWeather({...draft,projectId:project.id,projectName:project.name});
    if (!saved) {setError('Запись не подтверждена. Проверьте данные перед повтором.');return;}
    setDraft(createWeatherForm());
    setShowForm(false);
  };

  return (
    <section aria-label="Погода объекта">
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,flexWrap:'wrap',marginBottom:15}}>
        <b style={{color:C.text,fontSize:15}}>Журнал погоды</b>
        {canWrite&&typeof saveWeather==='function'&&<button type="button" style={{...btnO,minHeight:44}} onClick={()=>{setError('');setShowForm(v=>!v);}}>Добавить наблюдение</button>}
      </div>
      {canWrite&&showForm&&<div style={{...card,padding:16,marginBottom:12}}>
        <p style={{marginTop:0}}><b>{project.name} · объект №{project.id}</b></p>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,180px),1fr))',gap:10}}>
          <label>Дата наблюдения<input type="date" required value={draft.date} onChange={e=>update('date',e.target.value)} style={{...inp,width:'100%'}}/></label>
          <label>Погода<select value={draft.condition} onChange={e=>update('condition',e.target.value)} style={{...inp,width:'100%'}}>{WEATHER_CONDITIONS.map(w=><option key={w}>{w}</option>)}</select></label>
          <label>Температура (°C)<input type="number" step="any" inputMode="decimal" value={draft.temperature} onChange={e=>update('temperature',e.target.value)} style={{...inp,width:'100%'}}/></label>
          <label>Ветер (м/с)<input type="number" step="any" inputMode="decimal" value={draft.windSpeed} onChange={e=>update('windSpeed',e.target.value)} style={{...inp,width:'100%'}}/></label>
          <label>Примечание<input value={draft.notes} onChange={e=>update('notes',e.target.value)} style={{...inp,width:'100%'}}/></label>
        </div>
        {error&&<p role="alert">{error}</p>}
        <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}}>
          <SubmitButton onClick={submit} style={{...btnO,minHeight:44}}>Сохранить наблюдение</SubmitButton>
          <button type="button" onClick={()=>{setShowForm(false);setDraft(createWeatherForm());setError('');}} style={{...btnG,minHeight:44}}>Отмена</button>
        </div>
      </div>}
      {rows.length===0 ? <p style={{...card,padding:18,color:C.textMuted}}>Записей о погоде по этому объекту нет.</p> :
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,220px),1fr))',gap:10}}>
          {rows.map((row,index)=><div key={row.id??index} style={{...card,padding:12}}>
            <b style={{color:C.text,fontSize:13}}>{row.date}</b>
            <p style={{color:C.textSec,margin:'4px 0 0',fontSize:12}}>
              {(row.condition||'—')+' · '+(row.temperature!=null?row.temperature+'°C':'—')+(row.windSpeed!=null?' · ветер '+row.windSpeed+' м/с':'')}
            </p>
            {row.notes&&<p style={{color:C.textMuted,fontSize:11,margin:'4px 0 0'}}>{row.notes}</p>}
          </div>)}
        </div>}
    </section>
  );
}
