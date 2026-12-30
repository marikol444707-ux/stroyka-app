import React from 'react';
import { Archive, ChevronDown, ChevronUp, Edit2 } from 'lucide-react';
import { moscowTime, useCompanyZone } from '../utils/moscowTime';
import { formatRub } from '../utils/formatMoney';

function ProjectCardHeader({
  C,
  btnG,
  badge,
  project,
  statusColors,
  isOpen,
  total,
  canSeeFinance,
  canManage,
  canArchive,
  summary,
  onToggle,
  onEdit,
  onArchive,
}) {
  const summaryId = React.useId();
  const zone = useCompanyZone();
  const statusStyle = statusColors[project.status] || statusColors['Планирование'];

  return (
    <div className="project-card-header">
      <button type="button" className="project-card-summary" aria-expanded={isOpen}
        aria-label={(isOpen ? 'Свернуть проект ' : 'Открыть проект ') + project.name}
        aria-describedby={summary ? summaryId : undefined} onClick={onToggle}>
        <span id={summary ? summaryId : undefined} style={{flex:1,minWidth:0}}>
          {summary || <>
          <span className="project-card-heading">
            <b style={{fontSize:'15px',color:C.text}}>{project.name}</b>
            <span style={{...badge(statusStyle[0],statusStyle[1],statusStyle[2]),whiteSpace:'nowrap'}}>{project.status}</span>
          </span>
          <span className="project-card-meta">
            {project.client?.trim() && <span style={{fontSize:'12px',color:C.textSec}}>{'👤 '+project.client}</span>}
            {project.floors>1&&<span style={{fontSize:'12px',color:C.textSec}}>{'🏢 '+project.floors+' эт.'}</span>}
            {project.liters&&<span style={{fontSize:'12px',color:C.textSec}}>{'🔤 Лит. '+project.liters}</span>}
            {project.deadline&&<span style={{fontSize:'12px',color:C.textSec}}>{'📅 '+moscowTime(project.deadline, false, zone)}</span>}
            {project.openWarrantyCount>0&&<span style={{fontSize:'12px',color:C.warning}}>{'Гарантия: '+project.openWarrantyCount+' открытых'}</span>}
            {canSeeFinance&&<span style={{fontSize:'12px',color:C.textSec}}>{'💰 '+formatRub(total)+' / '+formatRub(project.budget||0)}</span>}
          </span>
          </>}
        </span>
        {isOpen ? <ChevronUp size={18} color={C.textMuted}/> : <ChevronDown size={18} color={C.textMuted}/>}
      </button>
      {(canManage || canArchive) && (
        <div className="project-card-actions">
          {canManage && <button type="button" title="Редактировать проект" onClick={onEdit}
            style={{...btnG,padding:'8px 10px',fontSize:'12px'}}>
            <Edit2 size={15}/>Изменить
          </button>}
          {canArchive && <button type="button" title="Завершить и отправить объект в архив" onClick={onArchive}
            style={{...btnG,padding:'8px 10px',fontSize:'12px'}}>
            <Archive size={15}/>В архив
          </button>}
        </div>
      )}
    </div>
  );
}

export default ProjectCardHeader;
