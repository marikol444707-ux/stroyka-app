import React from 'react';
import { projectDocumentReviewLinks, projectDocumentReworkLinks } from '../documents/projectDocumentReviewLinks';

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
    <section aria-label={title} style={{margin:'0 0 16px',minWidth:0}}>
      <details open style={{padding:12,borderRadius:10,border:'1px solid rgba(148,163,184,.28)',
        background:'rgba(30,41,59,.72)',color:'#e2e8f0'}}>
        <summary style={{cursor:'pointer',fontWeight:700,minHeight:28,overflowWrap:'anywhere'}}>
          {title} · {links.length}
        </summary>
        <div style={{display:'grid',gap:6,marginTop:8}}>
          {links.map(link=><button type="button" key={link.id}
            onClick={()=>{if (canAccess('projects')) navigateTo('projects',link);}}
            style={{textAlign:'left',padding:'8px 10px',minHeight:44,minWidth:0,display:'grid',gap:3,
              color:'#e2e8f0',background:'rgba(15,23,42,.55)',border:'1px solid rgba(148,163,184,.25)',
              borderRadius:8,cursor:'pointer',overflowWrap:'anywhere'}}>
            <strong>{link.label}</strong>
            <span style={{fontSize:12,color:'#cbd5e1'}}>{link.projectName}</span>
            {link.reason && <span style={{fontSize:12}}>Причина: {link.reason}</span>}
            {link.dueAt && <span style={{fontSize:12}}>Срок: {link.dueAt}</span>}
          </button>)}
        </div>
      </details>
    </section>
  );
}
