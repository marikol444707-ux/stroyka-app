import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProjectMaterialInspectionTab from './ProjectMaterialInspectionTab';
import ProjectCableJournalTab from './ProjectCableJournalTab';
import ProjectJournalsHubTab from './ProjectJournalsHubTab';
import ProjectsPage from './ProjectsPage';
import ProjectTabsNav from '../../components/ProjectTabsNav';
import ProjectWorkJournalPanel from '../../components/ProjectWorkJournalPanel';

test.each([['inspection', ProjectMaterialInspectionTab], ['cable', ProjectCableJournalTab]])('%s tab and print keep exact project identity', (_kind, Tab) => {
  const project = { id: 11, companyId: 2, name: 'Школа' };
  const own = { id: 1, companyId: 2, projectId: 11, projectName: 'Старое имя', materialName: 'OWN', cableBrand: 'OWN' };
  const foreign = { ...own, id: 2, companyId: 3, projectName: 'Школа', materialName: 'FOREIGN', cableBrand: 'FOREIGN' };
  const build = jest.fn(() => 'HTML');
  render(<Tab project={project} materialInspections={[own, foreign]} cableJournal={[own, foreign]}
    C={{}} Eye={() => null} badge={() => ({})} cableTypeOf={() => 'Кабель'} toNum={Number}
    journalDiagnosticMode="all" projectJournalDiagnostics={() => ({ stockWithoutInspection: [], cableWithoutJournal: [] })}
    buildMaterialInspectionContent={build} buildCableJournalContent={build} showPreview={jest.fn()} />);
  expect(screen.getByText('OWN')).toBeInTheDocument();
  expect(screen.queryByText('FOREIGN')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Печать журнала/ }));
  expect(build).toHaveBeenCalledWith([own], project, '', '');
});

test('journal hub does not show fake counts or diagnostic success when loading failed', async () => {
  const diagnostics = {
    inspectionIssue: 'Входной контроль: ошибка 409', cableIssue: 'Кабельный журнал не загружен',
    inspections: [], cables: [], projectStock: [], cableStock: [], stockWithoutInspection: [], cableWithoutJournal: [],
    smetaRows: [], smetaOutsideRows: [], aliasNeededRows: [], smetaInPlanRows: [], smetaOverRows: [],
  };
  const { container } = render(<ProjectJournalsHubTab C={{}} card={{}} project={{ name: 'Школа' }}
    hiddenActs={[]} prescriptionsList={[]} workJournal={[]} projectJournalDiagnostics={() => diagnostics} />);
  fireEvent.click(screen.getByText('Связанные журналы'));
  expect(await screen.findByText(diagnostics.inspectionIssue)).toBeInTheDocument();
  expect(screen.getByText(diagnostics.cableIssue)).toBeInTheDocument();
  for (const title of ['Входной контроль материалов', 'Кабельная продукция']) {
    const card = screen.getByText(title).parentElement.parentElement;
    expect(card.textContent).not.toContain('0 записей');
    expect(card.textContent).not.toContain('не связано');
  }
  expect(container.textContent).not.toContain('Есть несвязанные позиции');
});

test('related journals keep direct navigation without a redundant work journal card', async () => {
  const diagnostics = {
    inspections: [], cables: [], projectStock: [], cableStock: [], stockWithoutInspection: [], cableWithoutJournal: [],
    smetaRows: [], smetaOutsideRows: [], aliasNeededRows: [], smetaInPlanRows: [], smetaOverRows: [],
  };
  const select = jest.fn();
  const diagnose = jest.fn(() => diagnostics);
  const { container } = render(<ProjectJournalsHubTab C={{}} card={{}} project={{ id:1, name:'Синтетический объект' }}
    hiddenActs={[]} prescriptionsList={[]} tbJournal={[]} weatherLog={[]}
    projectJournalDiagnostics={diagnose} setActiveProjectTab={select}/>);
  const details = container.querySelector('details');
  expect(details.open).toBe(false);
  expect(diagnose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Связанные журналы'));
  expect(details.open).toBe(true);
  await waitFor(() => expect(diagnose).toHaveBeenCalled());
  const targets = [['АОСР','АОСР'], ['Входной контроль материалов','Входной контроль'],
    ['Кабельная продукция','Кабельная продукция'], ['Сметная сверка','Материалы'],
    ['Техника безопасности','Журнал ТБ'], ['Погода','Погода'],
    ['Предписания','Предписания'], ['Чат проекта','Чат']];
  for (const [label, target] of targets) {
    fireEvent.click(screen.getByRole('button', {name:label}));
    expect(select).toHaveBeenLastCalledWith(target);
  }
  expect(screen.queryByRole('button', {name:'Производство работ'})).not.toBeInTheDocument();
  expect(screen.getByText('Чат проекта').parentElement.parentElement.textContent).not.toContain('0 записей');
});

test('the project page opens the real work journal from a legacy journal entry', async () => {
  const project = {id:11, companyId:2, name:'Синтетический объект', status:'В работе'};
  const select = jest.fn();
  const ctx = {
    C:{}, card:{}, user:{id:7, role:'прораб'}, projects:[project], estimatesList:[], expandedProject:11,
    activeProjectTab:'Главный', visibleProjects:rows => rows,
    projectBudgetSpent:() => ({total:0}), ProjectCardHeader:() => null,
    ProjectTabsNav, ProjectWorkJournalPanel, setActiveProjectTab:select, setActiveTabGroup:jest.fn(),
    isProrab:() => true, isLeadership:() => false, isFinanceRole:() => false,
    hiddenActs:[], prescriptionsList:[], tbJournal:[], weatherLog:[], materials:[],
    materialReconciliationRows:() => [], workJournalPage:{},
    workJournal:[{id:1, projectId:11, companyId:2, date:'2026-01-01', description:'Тестовая работа',
      masterName:'Мастер', quantity:1, unit:'м2', status:'На проверке'}],
    matchSearch:() => true, listSearch:'', badge:() => ({}),
  };
  render(<ProjectsPage ctx={ctx}/>);
  expect(screen.getByRole('button', {name:'Работы', pressed:true})).toBeInTheDocument();
  expect(screen.queryByRole('button', {name:'Главный'})).not.toBeInTheDocument();
  expect(screen.getByText('Журнал производства работ')).toBeInTheDocument();
  expect(screen.getByText('На проверке: 1')).toBeInTheDocument();
  expect(screen.getByText('Тестовая работа')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Связанные журналы'));
  fireEvent.click(await screen.findByRole('button', {name:'АОСР'}));
  expect(select).toHaveBeenLastCalledWith('АОСР');
});
