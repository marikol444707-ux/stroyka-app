import { buildAppMenuItems } from './AppMenuItems';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { readFileSync } from 'fs';
import path from 'path';
import AppAuthenticatedShell from './AppAuthenticatedShell';

// Exercise the real shell and tab bar, isolating the business screens/modals.
jest.mock('../features/dashboard/DashboardPage', () => {
  const {useDirectorSummary} = require('../features/dashboard/useDirectorSummary');
  const Panel = require('../features/dashboard/DirectorSummaryPanel').default;
  function DirectorFixture({data, directorArchivePreference, actions}) {
    const summary = useDirectorSummary({API:'/api', enabled:true, companyContext:data.companyContext,
      archivePreference:directorArchivePreference});
    return <Panel summaryState={summary.state} recordsState={summary.recordsState}
      includeArchived={summary.includeArchived} onChangeArchive={summary.setIncludeArchived}
      onOpenMetric={summary.openMetric} onCloseMetric={summary.closeMetric}
      onOpenRecord={actions.navigateToRecord}/>;
  }
  return props => props.data?.user
    ? <DirectorFixture {...props}/>
    : <div data-testid="dashboard-content">Длинная страница</div>;
});
jest.mock('../features/estimates/EstimatesPage', () => () => null);
jest.mock('../features/projects/ProjectsPage', () => () => null);
jest.mock('../features/work-assignment', () => () => null);
jest.mock('./AppActionModals', () => () => null);
jest.mock('./AppBackofficePages', () => props => props.activePage === 'personnel' ? <div data-testid="personnel-page"/> : props.activePage === 'accounting' ? <div data-testid="accounting-page"/> : null);
jest.mock('./AppDirectoryPages', () => props => props.activePage === 'users' ? <div data-testid="users-page"/> : null);
jest.mock('./AppOperationsPages', () => () => null);
jest.mock('./AppProjectEditModals', () => () => null);
jest.mock('./AppSecondaryPages', () => props => ['analytics','activitylog'].includes(props.activePage) ? <div data-testid={props.activePage+'-page'}/> : null);
jest.mock('./AppWorkflowModals', () => () => null);
jest.mock('./PublicSitePage', () => () => <div data-testid="public-site"/>);
jest.mock('./ProjectSitePublicationPage', () => () => <div data-testid="publication-editor"/>);

const menuItems = buildAppMenuItems().filter(item => ['dashboard', 'projects', 'warehouse'].includes(item.id));
const css = readFileSync(path.join(__dirname, '../styles/safeArea.css'), 'utf8');

function shell(isMobile, activePage='dashboard', navProps={}) {
  return <AppAuthenticatedShell isMobile={isMobile} activePage={activePage}
    headerProps={{isMobile, activePage}} sidebarProps={{isMobile, sidebarVisible:false}}
    mobileBottomNavProps={{isMobile, activePage, menuItems, ...navProps}} />;
}

test('mobile navigation is the non-scrolling flex sibling of the page, not a viewport overlay', () => {
  const {container} = render(shell(true));
  const outer = container.querySelector('.app-authenticated-shell--mobile');
  const content = outer.querySelector('.app-scroll-content');
  const nav = screen.getByRole('navigation', {name:'Нижнее меню'});
  expect(content).toContainElement(screen.getByTestId('dashboard-content'));
  expect(content.nextElementSibling).toBe(nav);
  expect(content.parentElement).toHaveClass('app-authenticated-main');
  expect(content).not.toContainElement(nav);
  expect(nav.style.position).toBe('');
  expect(nav.style.bottom).toBe('');
  expect(content.style.paddingBottom).toBe('0px');
  expect(css).toMatch(/\.app-authenticated-shell--mobile\s*\{[^}]*position:\s*fixed;[^}]*overscroll-behavior:\s*none;/);
  expect(css).toMatch(/\.app-authenticated-shell\s*\{[^}]*height:\s*100dvh;/);
  expect(css).toMatch(/\.app-scroll-content\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
  expect(css).toMatch(/\.mobile-bottom-nav\s*\{[^}]*position:\s*relative;[^}]*flex:\s*0 0 auto;[^}]*min-height:\s*calc\(60px \+ var\(--safe-bottom\)\)/);
});

test('page switching remains available, with no second safe-area spacer in content', () => {
  const navigateTo=jest.fn();
  const {container,rerender}=render(shell(true,'dashboard',{navigateTo}));
  fireEvent.click(screen.getByRole('button',{name:'Объекты'}));
  expect(navigateTo).toHaveBeenCalledWith('projects');
  rerender(shell(true,'projects',{navigateTo}));
  const nav=screen.getByRole('navigation',{name:'Нижнее меню'});
  expect(nav.querySelector('[aria-current="page"]')).toHaveTextContent('Объекты');
  expect(container.querySelector('.app-scroll-content').style.paddingBottom).toBe('16px');
  rerender(shell(false,'projects'));
  expect(container.querySelector('.app-authenticated-shell')).not.toHaveClass('app-authenticated-shell--mobile');
  expect(container.querySelector('.mobile-bottom-nav')).not.toBeVisible();
});

test('site opens the customer view; authorized staff can still open publication', () => {
  const site = role => <AppAuthenticatedShell activePage="site" headerProps={{user:{role}, activePage:'site'}}/>;
  const {rerender} = render(site('директор'));
  expect(screen.getByTestId('public-site')).toBeInTheDocument();
  expect(screen.queryByTestId('publication-editor')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', {name:'Публикация'}));
  expect(screen.getByTestId('publication-editor')).toBeInTheDocument();
  rerender(site('менеджер_crm'));
  expect(screen.getByTestId('public-site')).toBeInTheDocument();
  expect(screen.queryByTestId('publication-editor')).not.toBeInTheDocument();
});

test.each([false,true])('People tabs preserve the old page IDs and render the existing screen (mobile=%s)', isMobile => {
  const items = buildAppMenuItems().filter(item => ['personnel','users'].includes(item.id));
  const open = jest.fn();
  function view(activePage, menuItems=items) {
    return <AppAuthenticatedShell activePage={activePage} isMobile={isMobile}
      headerProps={{isMobile,activePage,allMenuItems:items,menuItems,navigateTo:open}}
      sidebarProps={{isMobile,activePage,menuItems,navigateTo:open}}
      appBackofficePagesProps={{activePage}} appDirectoryPagesProps={{activePage}}/>;
  }
  const {rerender} = render(view('personnel'));
  const tabs = () => within(screen.getByRole('navigation', {name:'Разделы «Люди»'}));
  expect(screen.getByRole('heading', {name:'Люди'})).toBeInTheDocument();
  expect(tabs().getByRole('button', {name:'Сотрудники'})).toHaveAttribute('aria-current','page');
  expect(screen.getByTestId('personnel-page')).toBeInTheDocument();
  expect(screen.queryByTestId('users-page')).not.toBeInTheDocument();
  fireEvent.click(tabs().getByRole('button', {name:'Доступ'}));
  expect(open).toHaveBeenLastCalledWith('users');
  // Direct navigation to the old users ID selects the Access tab without redirect.
  rerender(view('users'));
  expect(tabs().getByRole('button', {name:'Доступ'})).toHaveAttribute('aria-current','page');
  expect(screen.getByTestId('users-page')).toBeInTheDocument();
  expect(screen.queryByTestId('personnel-page')).not.toBeInTheDocument();
  fireEvent.click(tabs().getByRole('button', {name:'Сотрудники'}));
  expect(open).toHaveBeenLastCalledWith('personnel');
  rerender(view('personnel', items.filter(item => item.id === 'personnel')));
  expect(screen.queryByRole('button', {name:'Доступ'})).not.toBeInTheDocument();
  expect(screen.getByTestId('personnel-page')).toBeInTheDocument();
});


test.each([false,true])('Control reuses existing screens and follows selected company (mobile=%s)', isMobile => {
  const items = buildAppMenuItems().filter(item => ['analytics','accounting','activitylog'].includes(item.id));
  const open=jest.fn();
  const view=(activePage, menuItems=items, selectedRole='директор') => <AppAuthenticatedShell isMobile={isMobile} activePage={activePage}
    headerProps={{isMobile,activePage,allMenuItems:items,menuItems,navigateTo:open,user:{role:'директор'},companyContext:{selectedCompany:{role:selectedRole}}}}
    sidebarProps={{isMobile,activePage,menuItems,navigateTo:open,user:{role:'директор'},companyContext:{selectedCompany:{role:selectedRole}}}}
    appBackofficePagesProps={{activePage}} appSecondaryPagesProps={{activePage}}/>;
  const {rerender}=render(view('analytics'));
  const tabs=()=>within(screen.getByRole('navigation',{name:'Разделы «Контроль»'}));
  expect(screen.getByRole('heading',{name:'Контроль'})).toBeInTheDocument();
  expect(tabs().getByRole('button',{name:'Сводка'})).toHaveAttribute('aria-current','page');
  expect(screen.getByTestId('analytics-page')).toBeInTheDocument();
  fireEvent.click(tabs().getByRole('button',{name:'Деньги и долги'}));
  expect(open).toHaveBeenLastCalledWith('accounting');
  rerender(view('accounting'));
  expect(screen.getByTestId('accounting-page')).toBeInTheDocument();
  expect(tabs().getByRole('button',{name:'Деньги и долги'})).toHaveAttribute('aria-current','page');
  fireEvent.click(tabs().getByRole('button',{name:'Журнал действий'}));
  expect(open).toHaveBeenLastCalledWith('activitylog');
  rerender(view('activitylog',items.filter(item=>item.id!=='accounting')));
  expect(screen.getByTestId('activitylog-page')).toBeInTheDocument();
  expect(tabs().getByRole('button',{name:'Журнал действий'})).toHaveAttribute('aria-current','page');
  expect(tabs().queryByRole('button',{name:'Деньги и долги'})).not.toBeInTheDocument();
  rerender(view('accounting',items.filter(item=>item.id==='accounting'),'бухгалтер'));
  expect(screen.queryByRole('navigation',{name:'Разделы «Контроль»'})).not.toBeInTheDocument();
  expect(screen.getByRole('heading',{name:'Бухгалтерия'})).toBeInTheDocument();
  expect(screen.getByTestId('accounting-page')).toBeInTheDocument();
});


test('director archive filter survives document navigation and stays scoped to account and company', async () => {
  const oldFetch = global.fetch;
  const navigateToRecord = jest.fn();
  global.fetch = jest.fn(async (url, options) => {
    const companyId = Number(options?.headers?.['X-Company-Id']);
    const includeArchived = url.endsWith('true');
    const amount = includeArchived ? '300.03' : '150.00';
    return {ok:true,json:async()=>url.includes('/records?') ?
      {companyId,includeArchived,metric:'payables',records:[{id:11,type:'invoice',title:'Тестовый счёт',amount}],
        recordSum:amount,matched:true,unit:'RUB'} :
      {companyId,includeArchived,available:true,metrics:[{key:'payables',label:'Кредиторка',amount,group:'obligations',unit:'RUB'}]}};
  });
  const view = (activePage, companyId=2, userId=7, role='директор') => {
    const user={id:userId,role};
    const companyContext={mode:'company',selectedCompanyId:companyId, selectedCompany:{companyId,role}};
    return <AppAuthenticatedShell activePage={activePage}
      headerProps={{activePage}} sidebarProps={{}}
      dashboardProps={{data:{user,companyContext},actions:{navigateToRecord}}}
      appBackofficePagesProps={{activePage}}/>;
  };
  try {
    const {rerender,unmount}=render(view('dashboard'));
    const archive=()=>screen.getByLabelText('Объекты в финансовой сводке');
    expect(archive()).toHaveValue('all');
    await screen.findByRole('button',{name:/Кредиторка.*300,03/});
    fireEvent.change(archive(),{target:{value:'active'}});
    fireEvent.click(await screen.findByRole('button',{name:/Кредиторка.*150,00/}));
    fireEvent.click(await screen.findByRole('button',{name:/Тестовый счёт/}));
    expect(navigateToRecord).toHaveBeenCalledWith(expect.objectContaining({id:11}));
    rerender(view('accounting'));
    expect(screen.queryByLabelText('Объекты в финансовой сводке')).toBeNull();
    rerender(view('dashboard'));
    expect(archive()).toHaveValue('active');
    await screen.findByRole('button',{name:/Кредиторка.*150,00/});
    expect(global.fetch).toHaveBeenLastCalledWith('/api/director-summary?includeArchived=false',expect.anything());
    expect(screen.queryByText('Тестовый счёт')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:/Кредиторка.*150,00/}));
    await screen.findByRole('button',{name:/Тестовый счёт/});
    expect(global.fetch).toHaveBeenLastCalledWith('/api/director-summary/records?metric=payables&includeArchived=false',expect.anything());

    rerender(view('dashboard',3));
    expect(archive()).toHaveValue('all');
    await screen.findByRole('button',{name:/Кредиторка.*300,03/});
    rerender(view('dashboard',2,8));
    expect(archive()).toHaveValue('all');
    await waitFor(()=>expect(global.fetch).toHaveBeenLastCalledWith('/api/director-summary?includeArchived=true',expect.objectContaining({headers:{'X-Company-Id':'2','X-Company-Mode':'company'}})));
    rerender(view('dashboard',2,7));
    expect(archive()).toHaveValue('active');
    await screen.findByRole('button',{name:/Кредиторка.*150,00/});
    rerender(view('dashboard',2,7,'бухгалтер'));
    expect(archive()).toHaveValue('all');
    await screen.findByRole('button',{name:/Кредиторка.*300,03/});
    unmount();
    render(view('dashboard'));
    expect(archive()).toHaveValue('all');
    await screen.findByRole('button',{name:/Кредиторка.*300,03/});
  } finally { global.fetch = oldFetch; }
});

test('«Ещё» возвращает фокус по Escape и закрывается при переходе в настольный режим', () => {
  const setShowMobileMenu = jest.fn();
  const view = (isMobile, showMobileMenu) => <AppAuthenticatedShell isMobile={isMobile} activePage="dashboard"
    headerProps={{isMobile,activePage:'dashboard'}} sidebarProps={{isMobile,sidebarVisible:false}}
    mobileBottomNavProps={{isMobile,menuItems,setShowMobileMenu}}
    overlayProps={{showMobileMenu,setShowMobileMenu,menuItems,activePage:'dashboard'}}/>;
  const {rerender} = render(view(true, false));
  const more = screen.getByRole('button', {name:'Ещё'});
  expect(more).toHaveAttribute('aria-expanded', 'false');
  more.focus();
  rerender(view(true, true));
  expect(more).toHaveAttribute('aria-expanded', 'true');
  const sheet = screen.getByRole('navigation', {name:'Все разделы'});
  const first = within(sheet).getAllByRole('button')[0];
  expect(first).toHaveFocus();
  fireEvent.keyDown(first, {key:'Escape'});
  expect(setShowMobileMenu).toHaveBeenCalledWith(false);
  rerender(view(true, false));
  expect(more).toHaveFocus();
  setShowMobileMenu.mockClear();
  rerender(view(true, true));
  rerender(view(false, true));
  expect(screen.queryByRole('navigation', {name:'Все разделы'})).toBeNull();
  expect(setShowMobileMenu).toHaveBeenCalledWith(false);
});
