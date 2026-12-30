import React from 'react';
import { displayDueDate, projectDocumentReviewLinks, projectDocumentReworkLinks } from '../documents/projectDocumentReviewLinks';
import './dashboardDocumentReview.css';

export default function DashboardDocumentReviewPanel({documents, projects, user, companyContext, canAccess, navigateTo}) {
  if (typeof canAccess !== 'function' || !canAccess('projects') || typeof navigateTo !== 'function') return null;
  const links = projectDocumentReviewLinks(documents, projects, user, companyContext);
  const rework = projectDocumentReworkLinks(documents, projects, user, companyContext);
  return <>
    <DocumentLinks title="Документы на согласование" links={links} canAccess={canAccess} navigateTo={navigateTo}/>
    <DocumentLinks title="Мои доработки документов" links={rework} canAccess={canAccess} navigateTo={navigateTo}/>
  </>;
}

function DocumentLinks({title, links, canAccess, navigateTo}) {
  if (!links.length) return null;
  return (
    <section aria-label={title} className="day-document-review">
      <details open>
        <summary>{title} · {links.length}</summary>
        <div>
          {links.map(link=><button type="button" key={link.id}
            onClick={()=>{if (canAccess('projects')) navigateTo('projects',link);}}>
            <strong>{link.label}</strong>
            <span>{link.projectName}</span>
            {link.reason && <span>Причина: {link.reason}</span>}
            {link.dueAt && <span>Срок: {displayDueDate(link.dueAt)}</span>}
          </button>)}
        </div>
      </details>
    </section>
  );
}
