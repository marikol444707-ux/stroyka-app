import { promptAction } from '../utils/actionDialogs';
import React from 'react';
import { CheckCircle, ChevronDown, ChevronRight, ChevronUp, FileText, GitBranch, Trash2 } from 'lucide-react';
import { formatRub } from '../utils/formatMoney';

export default function EstimateProjectGroupCard({
  hideMoney = false,
  C,
  card,
  badge,
  btnB,
  btnG,
  btnGr,
  btnO,
  btnR,
  projectName,
  groups,
  isOpen = false,
  onToggle,
  setSelectedEstimate,
  estimateTypeIcon,
  estimateKind,
  estimatePackage,
  estimateUpdatedTs,
  activeEstimateFromList,
  estimateTotal,
  estimateStatusView,
  estimateDisplayVersion,
  isArchivedEstimate,
  setEstimateStatusRemote,
  openEstimateDiffPreview,
  onCreateReconciliation,
  isLeadership,
  canActivate,
  canHardDeleteEstimate,
  deleteEstimateRemote,
}) {
  const isLeadershipUser = typeof isLeadership === 'function' ? isLeadership() : Boolean(isLeadership);
  const canActivateEstimate = canActivate == null ? isLeadershipUser : (typeof canActivate === 'function' ? canActivate() : Boolean(canActivate));
  const projectGroups = (groups || []).map(([key, items]) => {
    const sorted = [...items].sort((a, b) => {
      const rank = (estimate) => estimate.status === 'Активная' ? 0 : isArchivedEstimate(estimate) ? 2 : 1;
      return rank(a) - rank(b) || (estimateUpdatedTs(b) || Number(b.id || 0)) - (estimateUpdatedTs(a) || Number(a.id || 0));
    });
    const active = sorted.find(e => e.status === 'Активная') || null;
    const kind = estimateKind(active || sorted[0]);
    const pkg = estimatePackage(active || sorted[0]);
    const archivedCount = sorted.filter(isArchivedEstimate).length;
    const draftCount = sorted.filter(e => (e.status || 'Черновик') === 'Черновик').length;
    const activeCount = sorted.filter(e => e.status === 'Активная').length;
    const last = sorted[0];
    const prevForActive = active ? sorted.find(e => e.id !== active.id && isArchivedEstimate(e)) || sorted.find(e => e.id !== active.id) : null;
    const diff = active && prevForActive ? estimateTotal(active) - estimateTotal(prevForActive) : 0;
    return { key, sorted, active, kind, pkg, archivedCount, draftCount, activeCount, last, prevForActive, diff };
  });

  const projectTotal = projectGroups.reduce((sum, group) => sum + (group.kind==='Заказчик' && group.activeCount===1 && group.active ? estimateTotal(group.active) : 0), 0);
  const activeCount = projectGroups.reduce((sum, group) => sum + group.activeCount, 0);
  const archivedCount = projectGroups.reduce((sum, group) => sum + group.archivedCount, 0);
  const draftCount = projectGroups.reduce((sum, group) => sum + group.draftCount, 0);

  return (
    <div className="estimate-project-card" style={{ ...card, marginBottom: '8px', overflow: 'hidden' }}>
      <div
        onClick={onToggle}
        role="button"
        aria-expanded={isOpen}
        style={{ padding: '10px 12px', backgroundColor: C.bg, borderBottom: isOpen ? '1px solid ' + C.border : 'none', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', cursor: 'pointer' }}
      >
        <div style={{ minWidth: '260px', flex: 1 }}>
          <b style={{ color: C.text, fontSize: '15px' }}>{'🏗️ ' + projectName}</b>
          <p style={{ color: C.textSec, margin: '2px 0 0', fontSize: '11px' }}>
            {'Папок смет: ' + projectGroups.length + ' · согласованных ' + activeCount + ' · архив ' + archivedCount + (draftCount ? ' · черновиков ' + draftCount : '')}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: C.textSec }}>
          {!hideMoney && <b style={{ color: C.success, fontSize: '15px', whiteSpace: 'nowrap' }}>
            {formatRub(projectTotal)}
          </b>}
          {isOpen ? <ChevronUp size={18}/> : <ChevronDown size={18}/>}
        </div>
      </div>

      {isOpen && <div style={{ padding: '6px 8px' }}>
        {projectGroups.map(group => (
          <div key={group.key} style={{ marginBottom: '6px', border: '1px solid ' + C.border, borderRadius: '8px', overflow: 'hidden', backgroundColor: C.bgWhite }}>
            <div style={{ padding: '7px 10px', backgroundColor: C.bg, borderBottom: '1px solid ' + C.border, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ minWidth: '240px', flex: 1 }}>
                <b style={{ color: C.text, fontSize: '13px' }}>{estimateTypeIcon(group.kind) + ' ' + group.pkg}</b>
                <p style={{ color: C.textSec, margin: '2px 0 0', fontSize: '11px' }}>
                  {group.active
                    ? ('Текущая согласованная: ' + (group.active.name || 'смета') + ' · ' + estimateDisplayVersion(group.active, group.sorted))
                    : 'Нет текущей согласованной версии'}
                  {' · ' + group.kind + ' · черновиков ' + group.draftCount + ' · предыдущих ' + group.archivedCount}
                </p>
                {group.activeCount > 1 && <p role="alert" style={{ color: C.warning, margin: '3px 0 0', fontSize: '11px' }}>Найдено несколько согласованных версий. Оставьте одну текущую.</p>}
              </div>
              {!hideMoney && <div style={{ textAlign: 'right' }}>
                <b style={{ color: C.success, fontSize: '14px' }}>{group.active ? formatRub(estimateTotal(group.active)) : '—'}</b>
                {group.prevForActive && (
                  <p style={{ color: group.diff >= 0 ? C.warning : C.success, margin: '3px 0 0', fontSize: '11px' }}>
                    {(group.diff >= 0 ? '+' : '') + formatRub(group.diff) + ' к прошлой'}
                  </p>
                )}
              </div>}
            </div>

            <div style={{ padding: '2px 8px' }}>
              {group.sorted.map(est => {
                const canManageDraft = canHardDeleteEstimate || est.ownEstimate === true;
                const st = estimateStatusView(est, group.sorted);
                const isUsed = group.active?.id === est.id;
                const diffBase = hideMoney ? null : (group.active && group.active.id !== est.id) ? group.active : group.sorted.find(other => other.id !== est.id);
                return (
                  <div key={est.id} onClick={() => setSelectedEstimate(est)} style={{ padding: '7px 6px', borderBottom: '1px solid ' + C.border, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', cursor: 'pointer', opacity: isArchivedEstimate(est) ? 0.72 : 1 }}>
                    <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                      <b title={est.name} style={{ color: C.text, fontSize: '13px', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{isUsed ? '✓ ' : ''}{est.name}</b>
                      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '3px' }}>
                        <span style={badge(st.color, st.bg, st.border)}>{st.label}</span>
                        <span style={badge(C.textSec, C.bgGray, C.border)}>{estimateDisplayVersion(est, group.sorted)}</span>
                        {est.versionCount > 0 && <span style={badge(C.info, C.infoLight, C.infoBorder)}>{'история ' + est.versionCount}</span>}
                        {est.createdAt && <span style={{ color: C.textMuted, fontSize: '11px', alignSelf: 'center' }}>{String(est.createdAt).slice(0, 10)}</span>}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', flexShrink: 0 }}>
                      {!hideMoney && <b style={{ color: C.success, fontSize: '13px' }}>{formatRub(estimateTotal(est))}</b>}
                      {diffBase && <button onClick={e => { e.stopPropagation(); openEstimateDiffPreview(diffBase, est); }} style={{ ...btnB, padding: '4px 8px', fontSize: '11px' }}><FileText size={11} />Ведомость</button>}
                      {diffBase && onCreateReconciliation && <button onClick={e => { e.stopPropagation(); onCreateReconciliation(diffBase, est); }} style={{ ...(btnO || btnB), padding: '4px 8px', fontSize: '11px' }}><GitBranch size={11} />Сверка</button>}
                      {canActivateEstimate && est.status !== 'Активная' && <button onClick={e => { e.stopPropagation(); setEstimateStatusRemote(est, 'Активная'); }} style={{ ...btnGr, padding: '4px 8px', fontSize: '11px' }}><CheckCircle size={11} />Согласовать</button>}
                      {canActivateEstimate && est.status === 'Активная' && <button onClick={e => { e.stopPropagation(); setEstimateStatusRemote(est, 'Черновик'); }} style={{ ...btnG, padding: '4px 8px', fontSize: '11px' }}>Снять согласование</button>}
                      {canManageDraft && <button type="button" style={btnG} onClick={async event => {
                        event.stopPropagation();
                        const answer = await promptAction({
                          title: 'Переименовать смету', submitLabel: 'Сохранить',
                          fields: [{name: 'name', label: 'Название', required: true, defaultValue: est.name}],
                        });
                        const name = answer?.name?.trim();
                        if (name && name !== est.name) setEstimateStatusRemote(est, est.status || 'Черновик', name);
                      }}>Переименовать</button>}
                      {canManageDraft && !isArchivedEstimate(est) && <button type="button" style={btnG}
                        onClick={event => { event.stopPropagation(); setEstimateStatusRemote(est, 'Архив'); }}>В архив</button>}
                      {canManageDraft && est.status === 'Черновик' && <button onClick={e => { e.stopPropagation(); deleteEstimateRemote(est); }} title="Удалить неиспользуемый черновик" style={{ ...btnR, padding: '4px 8px', fontSize: '11px' }}><Trash2 size={11} />Удалить</button>}
                      <ChevronRight size={16} color={C.textMuted} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>}
    </div>
  );
}
