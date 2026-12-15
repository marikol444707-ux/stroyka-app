import React from 'react';

import { auditActionLabel, auditDescription } from '../utils/auditActionLabels';
import { moscowTime, useCompanyZone } from '../utils/moscowTime';

const activityTimeText = (value,zone) => value ? moscowTime(value,false,zone) : '';

const activityActionText = (row) => {
  const action = auditActionLabel(String(row?.action || '').trim());
  const description = String(auditDescription(row)).trim();
  if (action && description && description !== action) return `${action} — ${description}`;
  return action || description;
};

export const activityFeedItems = (auditLog,zone) => (
  (Array.isArray(auditLog) ? auditLog : [])
    .map((row, index) => ({
      id: row?.id ?? `audit-${index}`,
      action: activityActionText(row),
      user: String(row?.userName || '').trim(),
      time: activityTimeText(row?.createdAt,zone),
    }))
    .filter((item) => item.action || item.user)
);

export default function DashboardActivityPanel({ auditLog }) {
  const zone=useCompanyZone();
  const items = activityFeedItems(auditLog,zone);
  return (
    <div style={{background:'rgba(17,24,39,.88)',border:'1px solid rgba(148,163,184,.18)',borderRadius:'22px',padding:'20px',backdropFilter:'blur(24px)'}}>
      <h2 style={{margin:'0 0 12px',fontSize:'17px',color:'#f8fafc'}}>📜 Активность</h2>
      {items.slice(0,5).map((item)=>(
        <div key={item.id} style={{display:'flex',gap:'12px',padding:'10px 0',borderBottom:'1px solid rgba(148,163,184,.18)'}}>
          <div style={{width:'10px',height:'10px',borderRadius:'50%',background:'#f97316',boxShadow:'0 0 14px rgba(249,115,22,.8)',marginTop:'4px',flexShrink:0}}/>
          <div><div style={{fontSize:'13px',fontWeight:'700',color:'#f8fafc'}}>{item.action}</div><div style={{color:'#94a3b8',fontSize:'11px',marginTop:'2px'}}>{item.user+' · '+item.time}</div></div>
        </div>
      ))}
      {items.length===0&&<div style={{color:'#94a3b8',fontSize:'13px'}}>Пока нет активности</div>}
    </div>
  );
}
