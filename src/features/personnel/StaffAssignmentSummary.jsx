import React from 'react';
import { ROLE_LABELS } from '../../constants/roles';

// /staff provides the active membership for the company of this staff record.
// The user's home role and a suggested match by name are not this assignment.
export function staffAssignment(row) {
  const linked = Number(row.accessUserId) > 0;
  return {
    linked,
    role: linked ? row.accessRole || '' : '',
    projects: linked && Array.isArray(row.accessAssignedProjects) ? row.accessAssignedProjects : null,
    packages: linked && Array.isArray(row.accessAssignedPackages) ? row.accessAssignedPackages : null,
  };
}

function listLabel(items) {
  if (!items) return 'Нет сведений';
  return [...new Set(items.filter(Boolean))].join(' · ') || 'Не указаны';
}

export default function StaffAssignmentSummary({row, companyContext, C}) {
  const id = Number(row.companyId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const selected = companyContext?.selectedCompany;
  const company = Number(selected?.companyId) === id ? selected
    : companyContext?.companies?.find(item => Number(item.companyId) === id);
  const assignment = staffAssignment(row);
  const fields = [
    ['Компания', company?.companyName || company?.shortName || 'Компания №' + id],
    ['Должность', row.role || 'Не указана'],
    ['Статус сотрудника', row.status || 'Нет сведений'],
    ['Основной объект', row.project || 'Не указан'],
    ['Учётная запись', assignment.linked ? 'Связана' : 'Нет активной привязки'],
  ];
  if (assignment.linked) {
    fields.push(
      ['Роль в компании', ROLE_LABELS[assignment.role] || assignment.role || 'Нет сведений'],
      ['Назначенные объекты', listLabel(assignment.projects)],
      ['Пакеты работ', listLabel(assignment.packages)],
    );
  }
  return <dl aria-label="Компания и назначения сотрудника" style={{
    display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 190px),1fr))',
    gap:12, margin:'0 0 14px', padding:12, borderRadius:10,
    border:'1px solid '+C.border, backgroundColor:C.bgWhite, overflowWrap:'anywhere',
  }}>
    {fields.map(([label,value]) => <div key={label}>
      <dt style={{fontSize:12,color:C.textSec}}>{label}</dt>
      <dd style={{fontSize:14,color:C.text,fontWeight:600,margin:'3px 0 0'}}>{value}</dd>
    </div>)}
  </dl>;
}
