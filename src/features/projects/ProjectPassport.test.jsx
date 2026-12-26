import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import ProjectsPage from './ProjectsPage';
import ProjectTabsNav from '../../components/ProjectTabsNav';
import AccountingDocumentsPanel from '../../components/AccountingDocumentsPanel';
import { createDocumentActions } from '../documents/documentActions';
import { displayedProjectBudget } from '../../utils/projectBudgetDisplay';

const project = { id:11, companyId:2, name:'Синтетический объект', client:'Тестовый заказчик', status:'В работе', budget:0 };
const estimate = quantity => ({
  id:3, companyId:2, projectId:11, status:'Активная', smetaType:'Заказчик',
  sections:[{ name:'Работы', items:[{name:'Монтаж', type:'work', quantity, priceWork:100}]}],
});
const Icon = () => null;
const ui = { C:{}, card:{}, btnB:{}, btnG:{}, btnO:{} };
const makeActions = (p, estimatesList, isFinanceRole) => createDocumentActions({
  projects:[p], estimatesList, expByCategory:() => ({works:150}), isFinanceRole,
});
const pageContext = (p, estimatesList, role, showPreview) => {
  const isFinanceRole = () => role === 'директор';
  return {
    ...ui, user:null, companyContext:{mode:'company', selectedCompanyId:2, selectedCompany:{companyId:2, role}},
    projects:[p], estimatesList, expandedProject:p.id, activeProjectTab:'Паспорт',
    visibleProjects:rows=>rows, ProjectTabsNav, ProjectCardHeader:Icon, ProjectEconomyPanel:Icon,
    FileText:Icon, ScrollText:Icon, QrCode:Icon, Plus:Icon, X:Icon,
    projectBudgetSpent:()=>({total:150}), expByCategory:()=>({works:150}), projectEconomy:()=>({}),
    isFinanceRole, isLeadership:()=>false, EXPENSE_CATEGORIES:[], brigadeContracts:[],
    ProjectObjectLinksPanel:Icon, projectObjectLinks:()=>[], visibleEstimatesForCurrentUser:rows=>rows,
    projectPlanDone:()=>({plan:1000, done:0}), workJournal:[],
    ...makeActions(p, estimatesList, isFinanceRole),
    showPreview, setActiveProjectTab:jest.fn(), setActiveTabGroup:jest.fn(),
  };
};
const openOverviewPassport = () => {
  expect(screen.getByRole('button', {name:'Обзор', pressed:true})).toBeInTheDocument();
  const tabs = within(screen.getByRole('group', {name:'Вкладки: Обзор'}));
  expect(tabs.getByRole('button', {name:'Общее', pressed:true})).toBeInTheDocument();
  expect(tabs.queryByRole('button', {name:'Паспорт'})).not.toBeInTheDocument();
  const actions = screen.getAllByRole('button', {name:'Паспорт'});
  expect(actions).toHaveLength(1);
  expect(actions[0].style.minHeight).toBe('44px');
  fireEvent.click(actions[0]);
};

test('legacy passport opens the overview and shows a single real preview for the existing site role', () => {
  const showPreview = jest.fn();
  const ctx = pageContext(project, [estimate(10)], 'главный_инженер', showPreview);
  render(<ProjectsPage ctx={ctx}/>);
  openOverviewPassport();
  const [html,title] = showPreview.mock.calls[0];
  expect(title).toBe('Паспорт объекта — ' + project.name);
  expect(html).toContain('Тестовый заказчик');
  expect(html).not.toMatch(/ФИНАНСЫ:|<th>Бюджет<\/th>/);
});

test('object and accounting passport use the same budget and current project data before and after edits', () => {
  const showPreview = jest.fn();
  const versions = [
    {p:project, rows:[estimate(10)], total:1000},
    {p:{...project, client:'Изменённый заказчик', status:'Заморожен'}, rows:[estimate(12)], total:1200},
    {p:{...project, client:'Изменённый заказчик', budget:1600}, rows:[estimate(12)], total:1600},
  ];
  for (const {p, rows, total} of versions) {
    const ctx = pageContext(p, rows, 'директор', showPreview);
    const overview = render(<ProjectsPage ctx={ctx}/>);
    openOverviewPassport();
    const [overviewHtml] = showPreview.mock.calls.at(-1);
    expect(overviewHtml).toContain(p.client);
    expect(overviewHtml).toContain(p.status);
    expect(overviewHtml).toContain('<th>Бюджет</th><td>' + total.toLocaleString() + ' руб.');
    expect(overviewHtml).toContain('<td><b>' + (total-150).toLocaleString() + ' руб.</b></td>');
    overview.unmount();
    const accounting = render(<AccountingDocumentsPanel {...ui}
      accountingDocProject={p.name} projects={[p]} estimatesList={rows}
      projectPlanDone={()=>({done:0, plan:0})} badge={()=>null}
      materialControlSummaryForProject={()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})}
      buildPassportContent={ctx.buildPassportContent} showPreview={showPreview}/>);
    fireEvent.click(screen.getByText('Объект и приёмка'));
    fireEvent.click(screen.getByRole('button', {name:/Паспорт · Паспорт объекта/}));
    expect(showPreview.mock.calls.at(-1)[0]).toBe(overviewHtml);
    expect(displayedProjectBudget(p,rows)).toBe(total);
    accounting.unmount();
  }
});

test('overview keeps its existing loading guard instead of printing an incomplete passport', () => {
  const showPreview = jest.fn();
  const ctx = {...pageContext(project, [], 'директор', showPreview), estimatesPage:{loading:true}};
  const view = render(<ProjectsPage ctx={ctx}/>);
  expect(screen.getByRole('status')).toHaveTextContent(/Загружаем сметы/);
  expect(screen.queryByRole('button', {name:'Паспорт'})).not.toBeInTheDocument();
  expect(showPreview).not.toHaveBeenCalled();
  view.rerender(<ProjectsPage ctx={{...ctx, estimatesPage:{loading:false}}}/>);
  openOverviewPassport();
  expect(showPreview).toHaveBeenCalledTimes(1);
});
