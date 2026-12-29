import CombineRequests from './supply/CombineRequests';
import React from 'react';
import {
  SupplyRequestCard,
  SupplyRequestsEmpty,
  SupplyRequestsProjectHeader,
} from './supply/SupplyRequestsListParts';
import { supplyRequestListGroup } from '../utils/supplyUtils';

const MOBILE_PAGE = 20;

function RequestCards({ group, requests, cardProps }) {
  const [limit, setLimit] = React.useState(MOBILE_PAGE);
  const nextCard = React.useRef(null);
  const { C, isMobile, supplyExpandedId } = cardProps;
  const opened = requests.find(request => request.id === supplyExpandedId);
  const ordered = opened ? [opened, ...requests.filter(request => request !== opened)] : requests;
  const visible = isMobile ? ordered.slice(0, limit) : ordered;
  const more = Math.min(MOBILE_PAGE, requests.length - visible.length);

  const showMore = () => {
    nextCard.current = ordered[visible.length]?.id;
    setLimit(count => count + MOBILE_PAGE);
  };

  // The button moves below the new cards or disappears on the last page.
  React.useLayoutEffect(() => {
    const id = nextCard.current;
    nextCard.current = null;
    if (!isMobile || id == null) return;
    const card = document.getElementById('supply-request-' + id);
    if (!card) return;
    card.tabIndex = -1;
    card.focus({preventScroll:true});
    card.scrollIntoView?.({block:'start'});
  }, [limit, isMobile]);

  return (
    <div style={{ paddingLeft: '12px', borderLeft: '2px solid ' + C.border, marginLeft: '8px', overflowWrap: 'anywhere' }}>
      {visible.map(request => (
        <SupplyRequestCard key={request.id} {...cardProps} request={request} />
      ))}
      {more > 0 && (
        <button type="button" onClick={showMore}
          aria-label={['Показать ещё ' + more, group.project, group.label].filter(Boolean).join(' · ')}
          style={{ ...cardProps.btnG, width:'100%', minHeight:44, padding:'10px 12px',
            justifyContent:'center', whiteSpace:'normal', overflowAnchor:'none' }}>
          Показать ещё {more} · {visible.length} из {requests.length}
        </button>
      )}
    </div>
  );
}

function SupplyRequestsList(props) {
  const {
    C,
    card,
    badge,
    list,
    groupRequest = supplyRequestListGroup,
    supplyCollapsedProjects,
    setSupplyCollapsedProjects,
  } = props;

  React.useEffect(() => {
    if (!props.supplyExpandedId) return;
    const cardElement = document.getElementById('supply-request-' + props.supplyExpandedId);
    cardElement?.scrollIntoView?.({block:'nearest'});
  }, [props.supplyExpandedId]);

  if ((list || []).length === 0) {
    if (props.loading) return <p role="status">Загрузка…</p>;
    return <SupplyRequestsEmpty C={C} card={card} />;
  }

  const byProject = new Map();
  (list || []).forEach(request => {
    const group = groupRequest(request);
    if (!byProject.has(group.key)) byProject.set(group.key, { group, requests: [] });
    byProject.get(group.key).requests.push(request);
  });

  const hasOpenedRequest = ({requests}) => requests.some(request => request.id === props.supplyExpandedId);
  const groups = Array.from(byProject.values()).sort((a, b) => Number(hasOpenedRequest(b)) - Number(hasOpenedRequest(a)));
  return (
    <>
      {['прораб','директор','зам_директора'].includes(props.companyContext?.selectedCompany?.role || props.user?.role) && props.companyContext?.selectedCompanyId && (
        <CombineRequests key={props.companyContext.selectedCompanyId} requests={list} companyId={props.companyContext.selectedCompanyId}
          API={props.API} refreshData={props.refreshData} card={card} btnO={props.btnO} />
      )}
      {groups.map(({ group, requests }) => {
        const collapsed = supplyCollapsedProjects[group.key];
        return (
          <div key={group.key} style={{ marginBottom: '12px' }}>
            <SupplyRequestsProjectHeader
              C={C}
              card={card}
              badge={badge}
              project={group.project}
              groupLabel={group.label}
              groupBucket={group.bucket}
              requests={requests}
              collapsed={collapsed}
              onToggle={() => setSupplyCollapsedProjects({
                ...supplyCollapsedProjects,
                [group.key]: !collapsed,
              })}
            />
            {!collapsed && (
              <RequestCards key={JSON.stringify([props.user?.id, props.companyContext?.selectedCompanyId ?? requests[0]?.companyId])}
                group={group} requests={requests} cardProps={props} />
            )}
          </div>
        );
      })}
    </>
  );
}

export default SupplyRequestsList;
