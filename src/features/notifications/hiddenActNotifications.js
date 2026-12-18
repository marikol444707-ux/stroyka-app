import {projectIsClosed} from '../estimates/estimateProjectScope';

// Only the current, server-authorized review can produce a link. Stored
// notifications must never select a project on their own.
export function hiddenActNotifications(acts, projects, user, context) {
  const companyId = Number(context?.selectedCompanyId);
  const member = context?.selectedCompany;
  if (!user?.id || user.supportDataSession || !Number.isSafeInteger(companyId) || companyId <= 0
      || context.mode !== 'company' || context.loading || context.error || Number(member?.companyId) !== companyId
      || member.active === false || member.companyActive === false || member.readOnly
      || !['прораб', 'главный_инженер', 'директор'].includes(member.role)) return [];
  const allowed = new Map((projects || []).filter(p => !projectIsClosed(p)
    && Number(p.companyId ?? p.company_id) === companyId).map(p => [Number(p.id), p]));
  const result = [];
  for (const act of acts || []) {
    const review = act.internalReview;
    if (!review?.version || review.complete || review.nextRole !== member.role
        || Number(review.companyId) !== companyId || !Number.isSafeInteger(act.id) || act.id <= 0) continue;
    const project = allowed.get(Number(review.projectId));
    if (!project || !project.id || project.name !== act.projectName) continue;
    const returned = member.role === 'прораб';
    result.push({
      id: ['aosr', companyId, project.id, act.id, review.version, member.role].join(':'),
      type: 'work', recipientUserId: user.id, read: false, companyId,
      hiddenActId: act.id, projectId: project.id,
      text: [returned ? 'Вернули АОСР на доработку' : 'АОСР ждёт согласования',
        project.name, act.actNumber, act.workName, returned && review.reason].filter(Boolean).join(' · '),
    });
  }
  return result;
}
