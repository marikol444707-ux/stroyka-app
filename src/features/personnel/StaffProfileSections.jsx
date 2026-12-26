import React from 'react';
import StaffAssignmentSummary from './StaffAssignmentSummary';

// The row already contains company-scoped assignments. Switching sections
// only changes presentation; it never loads data or changes access.
export default function StaffProfileSections({row, companyContext, C, data}) {
  const companyId = Number(row.companyId);
  const hasAssignments = Number.isSafeInteger(companyId) && companyId > 0;
  const [section, setSection] = React.useState(hasAssignments ? 'assignments' : 'data');
  const active = hasAssignments ? section : 'data';
  const options = [
    ['data', 'Данные'],
    ...(hasAssignments ? [['assignments', 'Назначения']] : []),
  ];
  return <section aria-label="Карточка сотрудника" style={{minWidth:0, marginBottom:14}}>
    <div role="group" aria-label="Разделы карточки сотрудника"
      style={{display:'flex', flexWrap:'wrap', gap:8, marginBottom:10}}>
      {options.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={active===id}
          onClick={() => setSection(id)}
          style={{flex:'1 1 100px', minHeight:36, padding:'7px 10px', borderRadius:8,
            border:'1px solid '+(active===id ? C.accent : C.border),
            backgroundColor:active===id ? C.bgWhite : C.bg, color:C.text,
            fontWeight:active===id ? 700 : 400, cursor:'pointer'}}>
          {label}
        </button>
      ))}
    </div>
    {active==='assignments'
      ? <StaffAssignmentSummary row={row} companyContext={companyContext} C={C}/>
      : <div aria-label="Данные сотрудника" style={{overflowWrap:'anywhere'}}>{data}</div>}
  </section>;
}
