import { buildAppMenuItems } from './AppMenuItems';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { readFileSync } from 'fs';
import path from 'path';
import AppAuthenticatedShell from './AppAuthenticatedShell';

// Exercise the real shell and tab bar, isolating the business screens/modals.
jest.mock('../features/dashboard/DashboardPage', () => () => <div data-testid="dashboard-content">Длинная страница</div>);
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
