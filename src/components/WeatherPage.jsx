import React from 'react';
import { weatherRowsForProject } from '../features/weather/projectWeather';

// Compatibility destination for old links. The actual journal and observation
// form live in the project; there is no second work register here.
export default function WeatherPage({ C, btnG, card, projects=[], weatherLog=[], openProjectWeather }) {
  const unassigned=weatherLog.filter(row=>!row.projectId&&!row.project_id);
  return <div>
    <h3 style={{color:C.text}}>Журнал погоды</h3>
    <p style={{color:C.textSec}}>Выберите объект. Наблюдения и журнал производства работ находятся в разделе «Работы».</p>
    {projects.length===0&&<p>Доступных объектов нет.</p>}
    {projects.map(project=>{
      const rows=weatherRowsForProject(weatherLog,project);
      return <div key={[project.companyId??project.company_id,project.id].join('/')} style={{...card,padding:16,marginBottom:10,display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',justifyContent:'space-between'}}>
        <div><b>{project.name} · объект №{project.id}</b><p style={{margin:'4px 0 0',color:C.textSec}}>Наблюдений: {rows.length}</p></div>
        {openProjectWeather&&<button type="button" style={{...btnG,minHeight:44}} onClick={()=>openProjectWeather(project)}>Открыть погоду объекта №{project.id}</button>}
      </div>;
    })}
    {unassigned.length>0&&<div style={{...card,padding:16}}>
      <b>Исторические наблюдения без привязки к объекту</b>
      <p>Не включаются в журнал конкретного объекта до сверки.</p>
      {unassigned.map((row,i)=><p key={row.id??i}>{row.projectName||'Объект не указан'} · {row.date} · {row.condition} · {row.temperature}°C · ветер {row.windSpeed} м/с</p>)}
    </div>}
  </div>;
}
