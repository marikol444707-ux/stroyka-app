import React from 'react';
import { AssignmentLink } from '../notifications/AssignmentLink';
import { assignmentStats, visibleAssignmentTasks } from '../assignments/assignmentListScope';

export default function DashboardAssignmentsPanel({ tasks, user, companyContext, role, canAccess, navigateTo }) {
  const [, setLink] = React.useContext(AssignmentLink);
  if (companyContext?.loading || typeof canAccess !== 'function' || !canAccess('assignments')) return null;

  const companyId = Number(companyContext?.selectedCompanyId || user?.companyId || user?.company_id);
  const scoped = companyContext?.mode !== 'all_companies' && Boolean(user?.id)
    && Number.isSafeInteger(companyId) && companyId > 0 && typeof setLink === 'function';
  const rows = visibleAssignmentTasks(tasks);
  // These are not fresh server totals. The initial loader can leave an empty
  // array after a failed request; don't claim zero in this case or combine
  // totals from an ambiguous context during a company switch.
  const countsAvailable = scoped && Array.isArray(tasks) && tasks.length > 0
    && tasks.every(task => {
      const owner = task?.companyId ?? task?.company_id;
      return owner == null || Number(owner) === companyId;
    });
  const stats = countsAvailable ? assignmentStats(rows, user, role, undefined, companyId) : null;

  const open = scope => {
    if (!canAccess('assignments')) return;
    navigateTo('assignments');
    if (scoped) setLink({intent:'scope', scope, companyId, userId:user.id});
  };
  const style = {
    minHeight:44, minWidth:0, padding:'9px 12px', borderRadius:10, color:'#e2e8f0',
    border:'1px solid rgba(148,163,184,.28)', background:'rgba(30,41,59,.72)', cursor:'pointer',
    display:'flex', alignItems:'center', justifyContent:'space-between', gap:8, overflowWrap:'anywhere',
  };

  return (
    <section aria-label="Поручения на главной" style={{margin:'0 0 16px'}}>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 150px),1fr))',gap:8}}>
        {scoped && <>
          <button type="button" style={style} onClick={()=>open('mine')}>Мои дела{stats && <strong>{stats.mine}</strong>}</button>
          <button type="button" style={style} onClick={()=>open('incoming')}>На согласование{stats && <strong>{stats.incoming}</strong>}</button>
          <button type="button" style={style} onClick={()=>open('overdue')}>Просрочены{stats && <strong>{stats.overdue}</strong>}</button>
        </>}
        <button type="button" style={style} onClick={()=>open('all')}>{scoped ? 'Все поручения' : 'Реестр поручений'}</button>
      </div>
      {scoped && !stats && !['бухгалтер', 'кладовщик'].includes(role) && <p style={{color:'#94a3b8',fontSize:12,margin:'6px 0 0'}}>Счётчики недоступны — откройте реестр.</p>}
    </section>
  );
}
