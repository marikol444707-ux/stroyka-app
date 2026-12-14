import React from 'react';
import { C as DEFAULT_C } from '../constants/uiTheme';
import DashboardPage from '../features/dashboard/DashboardPage';
import EstimatesPage from '../features/estimates/EstimatesPage';
import ProjectsPage from '../features/projects/ProjectsPage';
import WorkAssignmentModal from '../features/work-assignment';
import AppActionModals from './AppActionModals';
import AppBackofficePages from './AppBackofficePages';
import AppDirectoryPages from './AppDirectoryPages';
import PaymentReadOnlyBanner from '../features/billing/PaymentReadOnlyBanner';
import SupportDataAccessNotice from '../features/platform-admin/SupportDataAccessNotice';
import DemoDataBanner from '../features/demo-data/DemoDataBanner';
import AppHeaderBar from './AppHeaderBar';
import AppOperationsPages from './AppOperationsPages';
import AppOverlayLayer from './AppOverlayLayer';
import AppProjectEditModals from './AppProjectEditModals';
import AppSecondaryPages from './AppSecondaryPages';
import AppSidebar from './AppSidebar';
import AppWorkflowModals from './AppWorkflowModals';
import ImagePreviewModal from './ImagePreviewModal';
import MobileBottomNav from './MobileBottomNav';
import PreviewModal from './PreviewModal';
import ProjectSitePublicationPage from './ProjectSitePublicationPage';

function MaxAppReturnBar({visible, onBack, isMobile, insetTop}) {
  if (!visible) return null;
  return (
    <div style={{
      display:'flex',
      alignItems:'center',
      justifyContent:'space-between',
      gap:'10px',
      paddingTop: insetTop ? `calc(${isMobile ? '8px' : '10px'} + var(--safe-top))` : (isMobile ? '8px' : '10px'),
      paddingRight: `calc(${isMobile ? '12px' : '24px'} + var(--safe-right))`,
      paddingBottom: isMobile ? '8px' : '10px',
      paddingLeft: `calc(${isMobile ? '12px' : '24px'} + var(--safe-left))`,
      background:'#111827',
      borderBottom:'1px solid rgba(148,163,184,.24)',
      color:'#e5e7eb',
      flexShrink:0,
    }}>
      <span style={{fontSize:isMobile ? '12px' : '13px',color:'#cbd5e1',fontWeight:700}}>MAX · рабочий режим</span>
      <button
        type="button"
        onClick={onBack}
        style={{
          border:'1px solid rgba(249,115,22,.5)',
          background:'#f97316',
          color:'#fff',
          borderRadius:'10px',
          padding:isMobile ? '8px 10px' : '8px 12px',
          fontWeight:800,
          fontSize:isMobile ? '12px' : '13px',
          whiteSpace:'nowrap',
        }}
      >
        ← Строй-Бот
      </button>
    </div>
  );
}

export default function AppAuthenticatedShell({
  activePage,
  companyRequisites,
  appActionModalsProps,
  appBackofficePagesProps,
  appDirectoryPagesProps,
  appOperationsPagesProps,
  appProjectEditModalsProps,
  appSecondaryPagesProps,
  appWorkflowModalsProps,
  C,
  canOpenProjects,
  dashboardProps,
  estimatesPageContext,
  headerProps,
  isMobile,
  mobileBottomNavProps,
  maxAppReturnProps,
  overlayProps,
  pageFallback,
  photoPreviewProps,
  previewProps,
  projectSiteProps,
  projectsPageContext,
  sidebarProps,
  workAssignmentProps,
}) {
  const theme = C || DEFAULT_C;
  const safePreviewProps = previewProps || {};
  return (
    <div className="app-authenticated-shell" style={{display:'flex',height:'100dvh',backgroundColor:theme.bg,position:'relative',overflow:'hidden'}}>
      {safePreviewProps.content && (
        <PreviewModal
          companyRequisites={companyRequisites}
          content={safePreviewProps.content}
          title={safePreviewProps.title}
          onClose={safePreviewProps.onClose}
          onPrint={safePreviewProps.onPrint}
        />
      )}
      <ImagePreviewModal {...(photoPreviewProps || {})} />

      <React.Suspense fallback={null}>
        <AppProjectEditModals {...(appProjectEditModalsProps || {})} />
        <AppActionModals {...(appActionModalsProps || {})} />
      </React.Suspense>

      <AppSidebar {...(sidebarProps || {})} />

      <div style={{flex:1,display:'flex',flexDirection:'column',overflow:'hidden',width:'100%',minWidth:0,marginLeft:isMobile?0:'240px'}}>
        <AppHeaderBar {...(headerProps || {})} />
        <PaymentReadOnlyBanner companyContext={(headerProps || {}).companyContext} />
        <SupportDataAccessNotice
          user={(headerProps || {}).user}
          API={(headerProps || {}).API || ''}
          companyContext={(headerProps || {}).companyContext}
        />
        <DemoDataBanner companyContext={(headerProps || {}).companyContext} />
        <MaxAppReturnBar {...(maxAppReturnProps || {})} isMobile={isMobile} insetTop={activePage==='dashboard'} />
        <div className="app-scroll-content" style={{flex:1,overflowY:'auto',backgroundColor:activePage==='dashboard'?'#0b1120':theme.bg,paddingTop:activePage==='dashboard'?0:(isMobile?'16px':'24px'),paddingRight:`calc(${activePage==='dashboard'?'0px':(isMobile?'16px':'24px')} + var(--safe-right))`,paddingBottom:activePage==='dashboard'?(isMobile?'calc(76px + var(--safe-bottom))':'0px'):`calc(${isMobile?'92px':'24px'} + var(--safe-bottom))`,paddingLeft:`calc(${activePage==='dashboard'?'0px':(isMobile?'16px':'24px')} + var(--safe-left))`,scrollPaddingBottom:isMobile?(activePage==='dashboard'?'calc(76px + var(--safe-bottom))':'calc(92px + var(--safe-bottom))'):undefined}}>
          <React.Suspense fallback={pageFallback}>
            {activePage === 'dashboard' && <DashboardPage {...(dashboardProps || {})} />}
            {activePage === 'projects' && canOpenProjects && <ProjectsPage ctx={projectsPageContext} />}
            {activePage === 'site' && ['system_owner', 'platform_admin'].includes(headerProps?.user?.role) && <ProjectSitePublicationPage {...(projectSiteProps || {})} />}
            <AppDirectoryPages {...(appDirectoryPagesProps || {})} />
            <AppOperationsPages {...(appOperationsPagesProps || {})} />
            <AppBackofficePages {...(appBackofficePagesProps || {})} />
            {activePage === 'estimates' && <EstimatesPage ctx={estimatesPageContext} />}
            <AppSecondaryPages {...(appSecondaryPagesProps || {})} />
          </React.Suspense>
        </div>
      </div>

      <MobileBottomNav {...(mobileBottomNavProps || {})} />
      <WorkAssignmentModal {...(workAssignmentProps || {})} />
      <AppWorkflowModals {...(appWorkflowModalsProps || {})} />
      <AppOverlayLayer {...(overlayProps || {})} />
    </div>
  );
}
