import { projectIsClosed } from '../estimates/estimateProjectScope';
import { positiveStoredId } from '../estimates/projectEstimateOwnership';

export const canReviewProjectDocuments = role => ['директор', 'зам_директора'].includes(role);

// A view of the current document registry, not a second register or task
// generator. Only records with an exact company and project link are eligible.
export function projectDocumentReviewLinks(documents, projects, user, context) {
  const companyId = positiveStoredId(context?.selectedCompanyId);
  const member = context?.selectedCompany;
  if (!positiveStoredId(user?.id) || user.supportDataSession || !companyId
    || context.mode !== 'company' || context.loading || context.error
    || positiveStoredId(member?.companyId) !== companyId || member.active === false
    || member.companyActive === false || member.readOnly
    || !canReviewProjectDocuments(user.role) || !canReviewProjectDocuments(member.role)) return [];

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
      || !['customer', 'contractor'].includes(doc.side) || doc.reviewStatus !== 'На согласовании') continue;
    seen.add(documentId);
    const project = byProject.get(projectId);
    const contentVersion = positiveStoredId(doc.contentVersion) || 1;
    const version = doc.contractVersion || '';
    const label = [doc.docType || 'Документ', doc.number ? '№ ' + doc.number : '№ записи ' + documentId,
      version ? 'версия ' + version : '', 'ред. ' + contentVersion].filter(Boolean).join(' · ');
    rows.push({
      id: ['document-review', companyId, projectId, documentId, contentVersion, user.id].join(':'),
      type: 'project', recordType: 'document', documentId, projectId, companyId,
      version, recipientUserId: user.id, read: false, documentReview: true,
      label, projectName: project.name,
      text: ['Документ ждёт согласования', project.name, label].filter(Boolean).join(' · '),
    });
  }
  return rows;
}
