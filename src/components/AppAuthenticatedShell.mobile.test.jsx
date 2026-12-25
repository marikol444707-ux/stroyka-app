import { buildAppMenuItems } from './AppMenuItems';
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'fs';
import path from 'path';
import AppAuthenticatedShell from './AppAuthenticatedShell';

// Exercise the real shell and tab bar, isolating the business screens/modals.
jest.mock('../features/dashboard/DashboardPage', () => () => <div data-testid="dashboard-content">Длинная страница</div>);
jest.mock('../features/estimates/EstimatesPage', () => () => null);
jest.mock('../features/projects/ProjectsPage', () => () => null);
jest.mock('../features/work-assignment', () => () => null);
jest.mock('./AppActionModals', () => () => null);
jest.mock('./AppBackofficePages', () => () => null);
jest.mock('./AppDirectoryPages', () => () => null);
jest.mock('./AppOperationsPages', () => () => null);
jest.mock('./AppProjectEditModals', () => () => null);
jest.mock('./AppSecondaryPages', () => () => null);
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
