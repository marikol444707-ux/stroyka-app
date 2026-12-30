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
import { controlMenuTabs, controlNavigationRole, peopleMenuTabs } from './AppMenuItems';
import AppWorkflowModals from './AppWorkflowModals';
import ImagePreviewModal from './ImagePreviewModal';
import MobileBottomNav from './MobileBottomNav';
import PreviewModal from './PreviewModal';
import ProjectSitePublicationPage from './ProjectSitePublicationPage';
import PublicSitePage from './PublicSitePage';

function WorkspaceNav({ activePage, tabs, label, navigateTo, theme }) {
  if (tabs.length < 2 || !tabs.some(tab => tab.id === activePage) || typeof navigateTo !== 'function') return null;
  return (
    <nav aria-label={label} style={{display:'flex',flexWrap:'wrap',gap:8,marginBottom:16}}>
      {tabs.map(tab => {
        const active = tab.id === activePage;
        return <button key={tab.id} type="button" aria-current={active?'page':undefined} onClick={()=>{if (!active) navigateTo(tab.id);}}
          style={{minHeight:44,padding:'8px 16px',borderRadius:10,border:'1px solid '+(active?theme.accent:theme.border),background:active?theme.accent:theme.bgWhite,color:active?'#fff':theme.text,fontWeight:700,cursor:'pointer'}}>{tab.label}</button>;
      })}
    </nav>
  );
}

function SiteWorkspace({ role, projectSiteProps }) {
  const canEditPublication = ['директор', 'зам_директора', 'system_owner', 'platform_admin'].includes(role);
  const [mode, setMode] = React.useState('view');
  if (!canEditPublication) {
    return <PublicSitePage onLogin={() => {}} />;
  }
  return (
    <div>
      <div role="tablist" aria-label="Сайт компании" style={{display:'flex',gap:8,marginBottom:12,flexWrap:'wrap'}}>
        <button type="button" role="tab" aria-selected={mode === 'view'} onClick={() => setMode('view')}>Клиентский вид</button>
        <button type="button" role="tab" aria-selected={mode === 'edit'} onClick={() => setMode('edit')}>Публикация</button>
      </div>
      {mode === 'view' ? <PublicSitePage onLogin={() => {}} /> : <ProjectSitePublicationPage {...(projectSiteProps || {})} />}
    </div>
  );
}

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
  // DashboardPage unmounts when opening primary records. Keep only the filter
  // preference in the authenticated shell, scoped to the user and company.
  const [archiveFilters, setArchiveFilters] = React.useState({});
  const directorContext = dashboardProps?.data?.companyContext;
  const directorUser = dashboardProps?.data?.user;
  const directorCompanyId = Number(directorContext?.selectedCompanyId);
  const directorUserId = Number(directorUser?.id);
  const directorRole = directorContext?.selectedCompany?.role || directorUser?.role;
  const archiveScope = directorContext?.mode === 'company' && !directorContext?.loading
    && !directorContext?.error && Number.isSafeInteger(directorUserId) && directorUserId > 0
    && Number.isSafeInteger(directorCompanyId) && directorCompanyId > 0
    && ['директор', 'зам_директора', 'бухгалтер'].includes(directorRole)
    ? JSON.stringify([directorUserId, directorCompanyId, directorRole]) : null;
  const directorArchivePreference = archiveScope ? {
    scope: archiveScope,
    includeArchived: archiveFilters[archiveScope] ?? true,
    setIncludeArchived: value => {
      if (typeof value === 'boolean') {
        setArchiveFilters(current => ({...current, [archiveScope]: value}));
      }
    },
  } : undefined;
  const safePreviewProps = previewProps || {};
  const shellRef = React.useRef(null);
  const moreButtonRef = React.useRef(null);
  const menuRequested = overlayProps?.showMobileMenu;
  const menuOpen = Boolean(isMobile && menuRequested);
  const setShowMobileMenu = overlayProps?.setShowMobileMenu;
  React.useEffect(() => {
    // Clear the request too, so returning to a small screen cannot reopen the sheet.
    if (!isMobile && menuRequested) setShowMobileMenu?.(false);
  }, [isMobile, menuRequested, setShowMobileMenu]);

  const dismissMenu = event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    setShowMobileMenu?.(false);
    moreButtonRef.current?.focus({preventScroll:true});
  };
  React.useLayoutEffect(() => {
    if (!isMobile || !shellRef.current) return undefined;
    const shell = shellRef.current;
    const nav = shell.querySelector('.mobile-bottom-nav');
    if (!nav) return undefined;
    const measure = () => shell.style.setProperty('--app-mobile-nav-height', `${nav.getBoundingClientRect().height}px`);
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(nav, {box:'border-box'});
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      shell.style.removeProperty('--app-mobile-nav-height');
    };
  }, [isMobile]);
  return (
    <div ref={shellRef} onKeyDown={menuOpen ? dismissMenu : undefined} className={`app-authenticated-shell${isMobile ? ' app-authenticated-shell--mobile' : ''}`} style={{backgroundColor:theme.bg}}>
      {safePreviewProps.content && (
        <PreviewModal
          companyRequisites={companyRequisites}
          companyContext={headerProps?.companyContext}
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

      <div className="app-authenticated-main" style={{marginLeft:isMobile?0:'240px'}}>
        <AppHeaderBar {...(headerProps || {})} />
        <PaymentReadOnlyBanner companyContext={(headerProps || {}).companyContext} />
        <SupportDataAccessNotice
          user={(headerProps || {}).user}
          API={(headerProps || {}).API || ''}
          companyContext={(headerProps || {}).companyContext}
        />
        <DemoDataBanner companyContext={(headerProps || {}).companyContext} />
        <MaxAppReturnBar {...(maxAppReturnProps || {})} isMobile={isMobile} insetTop={activePage==='dashboard'} />
        <div className="app-scroll-content" style={{backgroundColor:activePage==='dashboard'?'#0b1120':theme.bg,paddingTop:activePage==='dashboard'?0:(isMobile?'16px':'24px'),paddingRight:`calc(${activePage==='dashboard'?'0px':(isMobile?'16px':'24px')} + var(--safe-right))`,paddingBottom:activePage==='dashboard'?'0px':(isMobile?'16px':'calc(24px + var(--safe-bottom))'),paddingLeft:`calc(${activePage==='dashboard'?'0px':(isMobile?'16px':'24px')} + var(--safe-left))`,scrollPaddingBottom:isMobile?'16px':undefined}}>
          <React.Suspense fallback={pageFallback}>
            <WorkspaceNav activePage={activePage} tabs={peopleMenuTabs(headerProps?.menuItems)}
              label="Разделы «Люди»" navigateTo={headerProps?.navigateTo} theme={theme}/>
            <WorkspaceNav activePage={activePage}
              tabs={controlMenuTabs(headerProps?.menuItems, controlNavigationRole(headerProps?.user, headerProps?.companyContext))}
              label="Разделы «Контроль»" navigateTo={headerProps?.navigateTo} theme={theme}/>
            {activePage === 'dashboard' && <DashboardPage {...(dashboardProps || {})} directorArchivePreference={directorArchivePreference} />}
            {activePage === 'projects' && canOpenProjects && <ProjectsPage ctx={projectsPageContext} />}
            {activePage === 'site' && <SiteWorkspace role={headerProps?.user?.role} projectSiteProps={projectSiteProps} />}
            <AppDirectoryPages {...(appDirectoryPagesProps || {})} />
            <AppOperationsPages {...(appOperationsPagesProps || {})} />
            <AppBackofficePages {...(appBackofficePagesProps || {})} />
            {activePage === 'estimates' && <EstimatesPage ctx={estimatesPageContext} />}
            <AppSecondaryPages {...(appSecondaryPagesProps || {})} />
          </React.Suspense>
        </div>
        {/* Navigation owns its height outside the only scrolling content region. */}
        <MobileBottomNav {...(mobileBottomNavProps || {})} moreButtonRef={moreButtonRef} menuOpen={menuOpen} />
      </div>
      <WorkAssignmentModal {...(workAssignmentProps || {})} />
      <AppWorkflowModals {...(appWorkflowModalsProps || {})} />
      <AppOverlayLayer {...(overlayProps || {})} showMobileMenu={menuOpen} />
    </div>
  );
}
