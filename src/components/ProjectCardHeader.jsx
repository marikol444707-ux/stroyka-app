import React from 'react';
import { Archive, ChevronDown, ChevronUp, Edit2 } from 'lucide-react';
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
  onToggle,
  onEdit,
  onArchive,
}) {
  const statusStyle = statusColors[project.status] || statusColors['Планирование'];

  return (
    <div style={{padding:'14px 16px',cursor:'pointer'}} onClick={onToggle}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start'}}>
        <div style={{flex:1}}>
          <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'6px'}}>
            <b style={{fontSize:'15px',color:C.text}}>{project.name}</b>
            <span style={badge(statusStyle[0],statusStyle[1],statusStyle[2])}>{project.status}</span>
          </div>
          <div style={{display:'flex',gap:'15px',flexWrap:'wrap'}}>
            {project.client?.trim() && <span style={{fontSize:'12px',color:C.textSec}}>{'👤 '+project.client}</span>}
            {project.floors>1&&<span style={{fontSize:'12px',color:C.textSec}}>{'🏢 '+project.floors+' эт.'}</span>}
            {project.liters&&<span style={{fontSize:'12px',color:C.textSec}}>{'🔤 Лит. '+project.liters}</span>}
            {project.deadline&&<span style={{fontSize:'12px',color:C.textSec}}>{'📅 '+project.deadline}</span>}
            {canSeeFinance&&<span style={{fontSize:'12px',color:C.textSec}}>{'💰 '+formatRub(total)+' / '+formatRub(project.budget||0)}</span>}
          </div>
        </div>
        <div style={{display:'flex',gap:'6px',alignItems:'center'}}>
          {canManage&&<button type="button" title="Редактировать проект" onClick={e=>{e.stopPropagation();onEdit();}} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}><Edit2 size={11}/></button>}
          {canArchive&&<button onClick={e=>{e.stopPropagation();onArchive();}} title="Завершить и отправить объект в архив" style={{...btnG,padding:'5px 10px',fontSize:'11px'}}><Archive size={11}/></button>}
          {isOpen?<ChevronUp size={18} color={C.textMuted}/>:<ChevronDown size={18} color={C.textMuted}/>}
        </div>
      </div>
    </div>
  );
}

export default ProjectCardHeader;
