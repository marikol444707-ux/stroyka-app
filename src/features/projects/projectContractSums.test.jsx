import React from 'react';
import { render, screen } from '@testing-library/react';
import { formatRub } from '../../utils/formatMoney';
import ProjectOverviewTab, { brigadeCompletionLabel } from './ProjectOverviewTab';
import ProjectBrigadeBudgetSummary from '../../components/ProjectBrigadeBudgetSummary';
import ProjectBrigadesList from '../../components/ProjectBrigadesList';

const ownProject = { id: 11, companyId: 2, name: 'Школа' };
const contracts = [
  { id: 1, projectName: 'Школа', projectId: 11, companyId: 2, totalAmount: 1000, paidAmount: 100, doneAmount: 1000, status: 'Подписан', brigadeName: 'Своя бригада', contractorType: 'ИП' },
  { id: 2, projectName: 'Школа', projectId: 12, companyId: 3, totalAmount: 9000, paidAmount: 9000, doneAmount: 9000, status: 'Подписан', brigadeName: 'Чужая бригада', contractorType: 'ИП' },
  { id: 3, projectName: 'Школа', projectId: 13, companyId: 2, totalAmount: 4000, paidAmount: 0, doneAmount: 4000, status: 'Подписан', brigadeName: 'Другой объект', contractorType: 'ИП' },
];

const Icon = () => null;

test('brigade completion uses accepted work when the contract done amount is still zero', () => {
  const project = { id: 11, companyId: 2, name: 'Школа' };
  expect(brigadeCompletionLabel(
    [{ id: 1, totalAmount: 1000, doneAmount: 0 }],
    [{ projectId: 11, companyId: 2, status: 'Подтверждено', executionTotal: 250 }],
    project,
  )).toBe('25%');
  expect(brigadeCompletionLabel([{ id: 1, totalAmount: 1000, doneAmount: 0 }], [], project)).toBe('0%');
});

test('object card does not add another company or another object contract sum', () => {
  const own = formatRub(1000);
  const mixed = formatRub(14000);
  render(<ProjectOverviewTab project={ownProject} ctx={{
    C: {}, FileText: Icon, ScrollText: Icon, QrCode: Icon, Plus: Icon, X: Icon,
    ProjectObjectLinksPanel: Icon, projectObjectLinks: () => [], buildJPRContent: () => '',
    showPreview: jest.fn(), brigadeContracts: contracts, estimatesList: [],
    visibleEstimatesForCurrentUser: rows => rows, projectPlanDone: () => ({ plan: 0 }),
    workJournal: [], newTask: '', user: null,
  }} />);
  expect(screen.getAllByText(own).length).toBeGreaterThan(0);
  expect(screen.queryByText(mixed)).not.toBeInTheDocument();
});

test('brigade budget keeps only this object sum', () => {
  render(<ProjectBrigadeBudgetSummary
    project={ownProject}
    projectName={ownProject.name}
    brigadeContracts={contracts}
    smetaTotal={20000}
    C={{ text: '#111', textSec: '#666', dangerLight: '#fee', warningLight: '#ffd', successLight: '#efe', dangerBorder: '#f00', warningBorder: '#fa0', successBorder: '#0a0', danger: '#900' }}
    card={{}}
  />);
  expect(screen.getByText(/По 1 бригадам:/)).toHaveTextContent('1 000,00 ₽');
  expect(screen.getByText(/По 1 бригадам:/)).not.toHaveTextContent('14 000');
});

test('brigade list does not show or total another company contract', () => {
  render(<ProjectBrigadesList
    project={ownProject}
    projectName={ownProject.name}
    brigadeContracts={contracts}
    openBrigadeContract={jest.fn()}
    setBrigadeContracts={jest.fn()}
    C={{ text: '#111', textSec: '#666', accent: '#00f', success: '#090', danger: '#900', border: '#ddd', bg: '#fff' }}
    card={{}}
    btnR={{}}
  />);
  expect(screen.getByText('Своя бригада')).toBeInTheDocument();
  expect(screen.queryByText('Чужая бригада')).not.toBeInTheDocument();
  expect(screen.queryByText('Другой объект')).not.toBeInTheDocument();
  expect(screen.getByText('Всего к оплате бригадам').parentElement).toHaveTextContent('1 000,00 ₽');
});

test('a contract saved only by name still belongs to the single object', () => {
  render(<ProjectBrigadeBudgetSummary
    projectName="Лицей"
    brigadeContracts={[{ id: 5, projectName: 'Лицей', totalAmount: 2500, status: 'Подписан' }]}
    smetaTotal={10000}
    C={{ text: '#111', textSec: '#666', dangerLight: '#fee', warningLight: '#ffd', successLight: '#efe', dangerBorder: '#f00', warningBorder: '#fa0', successBorder: '#0a0', danger: '#900' }}
    card={{}}
  />);
  expect(screen.getByText(/По 1 бригадам:/)).toHaveTextContent('2 500,00 ₽');
});

test.each(['прораб','главный_инженер'])('overview excludes financial comparison and drafts for %s',role=>{
  render(<ProjectOverviewTab project={ownProject} ctx={{
    C:{}, FileText:Icon, ScrollText:Icon, QrCode:Icon, Plus:Icon, X:Icon,
    ProjectObjectLinksPanel:Icon,projectObjectLinks:()=>[],buildJPRContent:()=>'',
    showPreview:jest.fn(),brigadeContracts:[...contracts,{...contracts[0],id:7,status:'Черновик'}],
    estimatesList:[],visibleEstimatesForCurrentUser:rows=>rows, projectPlanDone:()=>({plan:12345}),
    workJournal:[],newTask:'',companyContext:{selectedCompany:{role}},user:null,
  }}/>);
  expect(screen.getByText('Подписанных договоров')).toBeInTheDocument();
  expect(screen.queryAllByText(/План по черновикам|По договорам|Смета заказчика|Подрядчикам/)).toHaveLength(0);
});
