import React, { useMemo, useState } from 'react';
import { ROLE_LABELS } from '../../constants/roles';
import {
  canManageProjectTeam,
  projectTeamFromStaff,
  staffAssignmentPayload,
  staffCurrentlyAssignedToProject,
  staffDisplayName,
  staffHasActiveCompanyBinding,
} from '../../utils/projectTeamUtils';

const roleLabel = (role) => ROLE_LABELS[role] || role;

function MemberRow({ C, member, archived, canManage, busy, onRemove, onRoleChange, actorRole }) {
  const packages = (member.packages || []).filter(Boolean);
  const roleOptions = Object.keys(ROLE_LABELS).filter((role) => {
    if (['заказчик', 'поставщик', 'system_owner'].includes(role)) return false;
    if (actorRole === 'зам_директора' && ['директор', 'зам_директора'].includes(role)) return false;
    return true;
  });
  return (
    <div
      data-testid={archived ? 'project-team-archive-member' : 'project-team-active-member'}
      style={{
        padding: '10px 12px',
        borderRadius: '8px',
        border: '1.5px solid ' + C.border,
        backgroundColor: archived ? C.bgGray || C.bg : C.bgWhite || C.bg,
      }}
    >
      <b style={{ color: C.text, fontSize: '13px', display: 'block' }}>{member.name}</b>
      <p style={{ margin: '4px 0 0', color: C.textSec, fontSize: '12px', lineHeight: 1.4 }}>
        {[
          member.position || null,
          member.systemRole ? 'роль: ' + roleLabel(member.systemRole) : null,
          archived && member.lastSystemRole ? 'последняя роль: ' + roleLabel(member.lastSystemRole) : null,
          member.status && archived ? member.status : null,
        ].filter(Boolean).join(' · ') || 'Должность не указана'}
      </p>
      {packages.length > 0 && (
        <p style={{ margin: '4px 0 0', color: C.textMuted, fontSize: '11px' }}>
          {'Зона ответственности: ' + packages.join(', ')}
        </p>
      )}
      {canManage && !archived && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
          {member.accessActive && member.systemRole && (
            <select
              aria-label={'Роль на объекте — ' + member.name}
              value={member.systemRole}
              disabled={busy}
              onChange={(event) => onRoleChange(member, event.target.value)}
              style={{ fontSize: '12px', padding: '4px 6px' }}
            >
              {roleOptions.map(role => (
                <option key={role} value={role}>{roleLabel(role)}</option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => onRemove(member)}
            style={{ fontSize: '12px', padding: '4px 8px' }}
          >
            Снять с объекта
          </button>
        </div>
      )}
    </div>
  );
}

export default function ProjectTeamPanel({
  C = {},
  card = {},
  btnG = {},
  isMobile = false,
  project,
  staff = [],
  companyId,
  staffAvailable = true,
  canManage = false,
  actorRole = '',
  API = '',
  refreshData,
}) {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const team = projectTeamFromStaff({ staff, project, companyId });
  const manage = Boolean(canManage && canManageProjectTeam(actorRole) && project?.name);
  const candidates = useMemo(() => (
    (staff || []).filter((row) => {
      if (!row || Number(row.companyId) !== Number(companyId)) return false;
      if (['Уволен', 'Уволена', 'Архив'].includes(String(row.status || '').trim())) return false;
      return !staffCurrentlyAssignedToProject(row, project);
    })
  ), [staff, companyId, project]);

  if (!staffAvailable) return null;

  const writeAssignment = async (row, payload) => {
    if (!row?.id || !API) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(API + '/staff/' + row.id + '/assignments', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(companyId ? { 'X-Company-Id': String(companyId), 'X-Company-Mode': 'company' } : {}),
        },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof body.detail === 'string' ? body.detail : 'Не удалось сохранить назначение');
      }
      if (typeof refreshData === 'function') await refreshData('projects', { afterWrite: true });
    } catch (err) {
      setError(err.message || 'Не удалось сохранить назначение');
    } finally {
      setBusy(false);
    }
  };

  const assignSelected = async () => {
    const row = (staff || []).find(item => String(item.id) === String(selectedStaffId));
    if (!row) return;
    await writeAssignment(row, staffAssignmentPayload(row, project.name, { assign: true }));
    setSelectedStaffId('');
  };

  const removeMember = async (member) => {
    const row = (staff || []).find(item => item.id === member.id);
    if (!row) return;
    await writeAssignment(row, staffAssignmentPayload(row, project.name, { assign: false }));
  };

  const changeRole = async (member, nextRole) => {
    const row = (staff || []).find(item => item.id === member.id);
    if (!row || !staffHasActiveCompanyBinding(row) || nextRole === member.systemRole) return;
    const payload = staffAssignmentPayload(row, project.name, { assign: true });
    await writeAssignment(row, { ...payload, systemRole: nextRole });
  };

  return (
    <section
      aria-label="Команда объекта"
      style={{
        ...card,
        padding: isMobile ? '12px' : '14px',
        marginBottom: '12px',
        backgroundColor: C.bgWhite,
        border: '1.5px solid ' + C.border,
      }}
    >
      <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '10px' }}>
        Команда объекта
      </b>
      {manage && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
          <select
            aria-label="Сотрудник для назначения на объект"
            value={selectedStaffId}
            disabled={busy}
            onChange={(event) => setSelectedStaffId(event.target.value)}
            style={{ fontSize: '12px', padding: '6px 8px', minWidth: isMobile ? '100%' : '220px' }}
          >
            <option value="">Назначить сотрудника</option>
            {candidates.map(row => (
              <option key={row.id} value={row.id}>
                {staffDisplayName(row) + (
                  !staffHasActiveCompanyBinding(row) && String(row.project || '').trim()
                    ? ' · сейчас: ' + String(row.project).trim()
                    : ''
                )}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || !selectedStaffId}
            onClick={assignSelected}
            style={{ ...btnG, padding: '6px 10px', fontSize: '12px' }}
          >
            Добавить в команду
          </button>
        </div>
      )}
      {error && <p role="alert" style={{ color: C.danger || '#b91c1c', fontSize: '12px' }}>{error}</p>}
      <div
        data-testid="project-team-active"
        style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fit,minmax(220px,1fr))', gap: '8px' }}
      >
        {team.active.map(member => (
          <MemberRow
            key={'active-' + member.id}
            C={C}
            member={member}
            canManage={manage}
            busy={busy}
            actorRole={actorRole}
            onRemove={removeMember}
            onRoleChange={changeRole}
          />
        ))}
      </div>
      {!team.active.length && (
        <p style={{ margin: 0, color: C.textMuted, fontSize: '12px' }}>На объект пока никто не назначен.</p>
      )}
      {team.archive.length > 0 && (
        <div style={{ marginTop: '12px' }}>
          <button
            type="button"
            onClick={() => setArchiveOpen(open => !open)}
            style={{ ...btnG, padding: '6px 10px', fontSize: '12px' }}
          >
            {archiveOpen ? 'Скрыть архив' : 'Архив (' + team.archive.length + ')'}
          </button>
          {archiveOpen && (
            <div
              data-testid="project-team-archive"
              style={{
                display: 'grid',
                gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fit,minmax(220px,1fr))',
                gap: '8px',
                marginTop: '8px',
              }}
            >
              {team.archive.map(member => (
                <MemberRow key={'archive-' + member.id} C={C} member={member} archived />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
