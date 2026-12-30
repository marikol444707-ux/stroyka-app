import { selectableActiveProjectsForUser } from '../../utils/accessUtils';
import { ROLES } from '../../constants/roles';
import { projectIsClosed } from '../estimates/estimateProjectScope';
import { positiveStoredId } from '../estimates/projectEstimateOwnership';

export function displayDueDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(value)) return value;
  return value.split('-').reverse().join('.');
}

export const canReviewProjectDocuments = role => ['директор', 'зам_директора'].includes(role);

// A view of the current document registry, not a second register or task
// generator. Only records with an exact company and project link are eligible.
export function projectDocumentReviewLinks(documents, projects, user, context) {
  if (!canReviewProjectDocuments(user?.role) || !canReviewProjectDocuments(context?.selectedCompany?.role)) return [];
  return documentLinks(documents, projects, user, context, false);
}

// Only existing internal document editors with the existing project screen.
export function projectDocumentReworkLinks(documents, projects, user, context) {
  if (!['директор', 'зам_директора', 'главный_инженер', 'прораб', 'сметчик'].includes(user?.role)
    || user.role !== context?.selectedCompany?.role || !ROLES[user.role]?.includes('projects')) return [];
  return documentLinks(documents, selectableActiveProjectsForUser(Array.isArray(projects) ? projects.filter(Boolean) : [], user), user, context, true);
}

function documentLinks(documents, projects, user, context, rework) {
  const companyId = positiveStoredId(context?.selectedCompanyId);
  const member = context?.selectedCompany;
  if (!positiveStoredId(user?.id) || user.supportDataSession || !companyId
    || context.mode !== 'company' || context.loading || context.error
    || positiveStoredId(member?.companyId) !== companyId || member.active === false
    || member.companyActive === false || member.readOnly) return [];

  const byProject = new Map((Array.isArray(projects) ? projects : [])
    .filter(p => p && positiveStoredId(p.id) && !p.archivedAt && !projectIsClosed(p)
      && positiveStoredId(p.companyId ?? p.company_id) === companyId)
    .map(p => [positiveStoredId(p.id), p]));
  const seen = new Set();
  const rows = [];
  for (const doc of Array.isArray(documents) ? documents : []) {
    const documentId = positiveStoredId(doc?.id);
    const projectId = positiveStoredId(doc?.projectId ?? doc?.project_id);
    if (!documentId || seen.has(documentId) || !byProject.has(projectId)
      || positiveStoredId(doc.companyId ?? doc.company_id) !== companyId || doc.archivedAt
      || !['customer', 'contractor'].includes(doc.side)
      || doc.reviewStatus !== (rework ? 'Возвращён' : 'На согласовании')) continue;
    if (rework) {
      // A stated assignee takes precedence; an invalid explicit ID is not a
      // reason to infer a recipient. Older records may have only the creator.
      const recipient = doc.reviewAssigneeId == null || doc.reviewAssigneeId === ''
        ? doc.createdByUserId : doc.reviewAssigneeId;
      if (positiveStoredId(recipient) !== positiveStoredId(user.id) || doc.signStatus === 'Аннулирован') continue;
    }
    seen.add(documentId);
    const project = byProject.get(projectId);
    const contentVersion = positiveStoredId(doc.contentVersion) || 1;
    const version = doc.contractVersion || '';
    const label = [doc.docType || 'Документ', doc.number ? '№ ' + doc.number : '№ записи ' + documentId,
      version ? 'версия ' + version : '', 'ред. ' + contentVersion].filter(Boolean).join(' · ');
    const reason = doc.reviewReason || '';
    const dueAt = doc.reviewDueAt || '';
    rows.push({
      id: [rework ? 'document-rework' : 'document-review', companyId, projectId, documentId, contentVersion, user.id].join(':'),
      type: rework ? 'documentRework' : 'project', recordType: 'document', documentId, projectId, companyId,
      version, recipientUserId: user.id, read: false,
      ...(rework ? {documentRework: true, reason, dueAt} : {documentReview: true}),
      label, projectName: project.name,
      text: [rework ? 'Документ возвращён на доработку' : 'Документ ждёт согласования',
        project.name, label, ...(rework ? [reason, dueAt ? 'срок ' + dueAt : ''] : [])].filter(Boolean).join(' · '),
    });
  }
  return rows;
}
