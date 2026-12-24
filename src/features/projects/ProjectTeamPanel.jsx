import React, { useState } from 'react';
import { ROLE_LABELS } from '../../constants/roles';
import { projectTeamFromStaff } from '../../utils/projectTeamUtils';

const roleLabel = (role) => ROLE_LABELS[role] || role;

function MemberRow({ C, member, archived }) {
  const packages = (member.packages || []).filter(Boolean);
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
}) {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const team = projectTeamFromStaff({ staff, project, companyId });

  if (!staffAvailable) return null;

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
      <div
        data-testid="project-team-active"
        style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fit,minmax(220px,1fr))', gap: '8px' }}
      >
        {team.active.map(member => (
          <MemberRow key={'active-' + member.id} C={C} member={member} />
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
