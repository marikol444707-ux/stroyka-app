import React from 'react';
import {act, fireEvent, render, screen, within} from '@testing-library/react';
import {Archive, Plus} from 'lucide-react';
import ProjectCardHeader from '../../components/ProjectCardHeader';
import ProjectDocumentsRegistryPanel from '../../components/ProjectDocumentsRegistryPanel';
import ProjectsPage from './ProjectsPage';
import {contractSearchTarget} from './projectContractScope';
import {RecordFocus} from '../navigation/RecordFocus';

jest.mock('../../features/customer-settlement/CustomerSettlementPanel',()=>()=>null);

const company = id => ({mode:'company',selectedCompanyId:id,selectedCompany:{companyId:id,role:'директор'}});
const projects = [
  {id:1,companyId:4,name:'Северный',client:'ООО Ёлка',address:'Улица Дубовая',status:'В работе',progress:0,budget:8510.25},
  {id:2,companyId:4,name:'Маяк',status:'Планирование'},
  {id:3,companyId:4,name:'Сданный',archived:true,status:'Завершён'},
  {id:4,companyId:4,name:'Гарантийный',archived:true,status:'Завершён'},
  {id:5,companyId:4,name:'Скрытый',status:'Заморожен'},
];

function Draft() {
  return <input aria-label="Черновик"/>;
}

function page(overrides = {}) {
  return <ProjectsPage ctx={{
    C:{},badge:()=>({}),Archive,Plus,ProjectCardHeader,ProjectTabsNav:Draft,
    user:{id:6,role:'директор'},companyContext:company(4),isLeadership:true,isFinanceRole:true,
    projects,projectBudgetSpent:()=>({total:147.23}),estimatesList:[],
    visibleProjects:rows=>rows.filter(p=>p.id!==5),
    warrantyDefects:[{projectId:4,status:'Открыт'}],
    setEditingItem:jest.fn(),setShowForm:jest.fn(),...overrides,
  }}/>;
}

const search = value => fireEvent.change(screen.getByRole('searchbox'),{target:{value}});

test('search works within permitted projects, handles ё, combines with status and resets',()=>{
  render(page());
  expect(screen.getByText('Показано 3 из 3')).toBeVisible();
  expect(screen.getByText('Показано 3 из 3')).toHaveAttribute('aria-live','polite');
  expect(screen.queryByText('Скрытый')).toBeNull();
  expect(screen.queryByText('Заморожен')).toBeNull();
  for (const term of ['СЕВЕР',' дубовая  ','ООО   елка']) {
    search(term);
    expect(screen.getByText('Северный')).toBeVisible();
    expect(screen.queryByText('Маяк')).toBeNull();
  }
  fireEvent.change(screen.getByLabelText('Статус объекта'),{target:{value:'Планирование'}});
  expect(screen.getByText(/Ничего не найдено/)).toBeVisible();
  fireEvent.click(screen.getByText('Сбросить'));
  expect(screen.getByText('Маяк')).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('');
});

test('open warranty stays visible, archive and a different company start without the previous search',()=>{
  const setShowArchive=jest.fn();
  const {rerender}=render(page({setShowArchive}));
  expect(screen.getByText(/Гарантия · открыто 1/)).toBeVisible();
  expect(screen.queryByText('Сданный')).toBeNull();
  search('Северный');
  fireEvent.click(screen.getByRole('button',{name:'Архив'}));
  expect(setShowArchive).toHaveBeenCalledWith(true);
  rerender(page({showArchive:true}));
  expect(screen.getByText('Сданный')).toBeVisible();
  expect(screen.getAllByText('Вернуть в работу')).toHaveLength(2);
  expect(screen.queryByText('Новый проект')).toBeNull();
  search('Сданный');
  rerender(page({companyContext:company(8),showArchive:true,projects:[]}));
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(screen.getByText('Архив пуст')).toBeVisible();
  expect(screen.getByRole('button',{name:'Активные'})).toBeEnabled();
});

test('a hidden open tab keeps its draft and an external navigation can reveal a filtered project',()=>{
  const {rerender}=render(page({expandedProject:1}));
  fireEvent.change(screen.getByLabelText('Черновик'),{target:{value:'Замер'}});
  search('Маяк');
  expect(screen.getByLabelText('Черновик')).not.toBeVisible();
  search('');
  expect(screen.getByLabelText('Черновик')).toHaveValue('Замер');
  search('Северный');
  rerender(page({expandedProject:2}));
  expect(screen.getByRole('button',{name:'Свернуть проект Маяк'})).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('');
});

test('progress distinguishes missing, zero and confirmed work, and uses the nearest linked unfinished stage',()=>{
  const stage={projectId:1,companyId:4,status:'В работе',endDate:'2027-01-12'};
  const {rerender}=render(page({projectStages:[
    {...stage,name:'Чужой',companyId:7},{...stage,name:'Завершённый',status:'Завершён'},
    {...stage,name:'Позже',endDate:'2027-02-10'},{...stage,name:'Фасад'},
  ]}));
  const first = within(screen.getByRole('button',{name:'Открыть проект Северный'}));
  expect(first.getByRole('progressbar')).toHaveAttribute('value','0');
  expect(first.getByText('Фасад · до 12.01.2027')).toBeVisible();
  expect(screen.queryByText(/Чужой|Завершённый|Позже/)).toBeNull();
  expect(within(screen.getByRole('button',{name:'Открыть проект Маяк'})).queryByRole('progressbar')).toBeNull();
  rerender(page({projects:[{...projects[0],estimateSummary:{source:'confirmed',percent:68},deadline:'2020-05-06'}]}));
  expect(screen.getByText('68%')).toBeVisible();
  expect(screen.getByText('Срок истёк · 06.05.2020')).toBeVisible();
});

test('director layout keeps financial permissions and project actions independent',()=>{
  const setExpandedProject=jest.fn(),setActiveProjectTab=jest.fn(),editProject=jest.fn();
  const ctx={projects:[projects[0]],setExpandedProject,setActiveProjectTab,editProject,projectAiSummaries:{'4:1:директор':{}}};
  const {rerender}=render(page({...ctx,darkMode:true}));
  expect(screen.getByText(/147,23/)).toBeVisible();
  expect(screen.getByText(/8 510,25/)).toBeVisible();
  fireEvent.click(screen.getByText('Изменить'));
  expect(editProject).toHaveBeenCalledWith(projects[0]);
  expect(setExpandedProject).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Открыть проект Северный'}));
  expect(setExpandedProject).toHaveBeenCalledWith(1);
  expect(setActiveProjectTab).toHaveBeenCalledWith('Общее');
  rerender(page({...ctx,isFinanceRole:false}));
  expect(screen.queryByText(/147,23|8 510,25/)).toBeNull();
  rerender(page({...ctx,companyContext:{...company(4),selectedCompany:{companyId:4,role:'прораб'}}}));
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByText(/147,23|8 510,25/)).toBeNull();
});

test('сумма сметы в списке не получает подпись бюджета при нуле в карточке',()=>{
  const row = {...projects[0],budget:0,estimateSummary:{source:'confirmed',plan:2400000,budget:2400000,percent:10}};
  const {rerender}=render(page({projects:[row]}));
  expect(screen.getByText('По смете')).toHaveTextContent('2 400 000,00');
  expect(screen.queryByText('Бюджет')).toBeNull();
  rerender(page({projects:[{...row,budget:18750000}]}));
  expect(screen.getByText('Бюджет')).toHaveTextContent('18 750 000,00');
});

const reportIntent = {recordType:'master_report', id:'master-report:71', companyId:4, userId:6, projectId:1};
function withIntent(intent) {
  return <RecordFocus.Provider value={[intent, jest.fn()]}>{page({expandedProject:1})}</RecordFocus.Provider>;
}

test('a report link reveals the same expanded project behind search and status without remounting its draft',()=>{
  const {rerender}=render(withIntent(null));
  const draft=screen.getByLabelText('Черновик');
  fireEvent.change(draft,{target:{value:'Замер'}});
  search('Маяк');
  fireEvent.change(screen.getByLabelText('Статус объекта'),{target:{value:'Планирование'}});
  expect(draft).not.toBeVisible();
  rerender(withIntent(reportIntent));
  rerender(withIntent(null));
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(screen.getByLabelText('Статус объекта')).toHaveValue('');
  expect(screen.getByLabelText('Черновик')).toBe(draft);
  expect(draft).toBeVisible();
  expect(draft).toHaveValue('Замер');
  search('Маяк');
  expect(draft).not.toBeVisible();
});

test('report navigation preserves matching filters and ignores unrelated intents',()=>{
  const {rerender}=render(withIntent(null));
  search('Север');
  rerender(withIntent(reportIntent));
  expect(screen.getByRole('searchbox')).toHaveValue('Север');
  rerender(withIntent(null));
  search('Маяк');
  for (const change of [{companyId:8},{userId:9},{projectId:2},{recordType:'master_report_return'}]) {
    rerender(withIntent({...reportIntent,...change}));
    expect(screen.getByRole('searchbox')).toHaveValue('Маяк');
    expect(screen.getByLabelText('Черновик')).not.toBeVisible();
  }
});

test.each([
  {recordType:'project', id:1, companyId:4},
  {recordType:'document', id:71, companyId:4, projectId:1},
])('a new $recordType search hit reveals a hidden open card only once', intent=>{
  const {rerender}=render(withIntent(null));
  const draft=screen.getByLabelText('Черновик');
  fireEvent.change(draft,{target:{value:'Замер'}});
  search('Маяк');
  fireEvent.change(screen.getByLabelText('Статус объекта'),{target:{value:'Планирование'}});
  expect(draft).not.toBeVisible();
  rerender(withIntent(intent));
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(screen.getByLabelText('Статус объекта')).toHaveValue('');
  expect(screen.getByLabelText('Черновик')).toBe(draft);
  expect(draft).toBeVisible();
  expect(draft).toHaveValue('Замер');

  // RecordFocus may still hold the last selection when the user filters again.
  search('Маяк');
  rerender(withIntent(intent));
  expect(draft).not.toBeVisible();
  rerender(withIntent({...intent}));
  expect(draft).toBeVisible();
  search('Север');
  rerender(withIntent({...intent}));
  expect(screen.getByRole('searchbox')).toHaveValue('Север');
});

test('unrelated search hits do not reset the object list',()=>{
  const {rerender}=render(withIntent(null));
  search('Маяк');
  for (const intent of [
    {recordType:'project', id:1, companyId:8},
    {recordType:'project', id:2, companyId:4},
    {recordType:'project', id:1, companyId:4, userId:9},
    {recordType:'document', id:1, companyId:4},
    {recordType:'document', id:1, companyId:4, projectId:2},
    {recordType:'assignment', id:1, companyId:4, projectId:1},
  ]) {
    rerender(withIntent(intent));
    expect(screen.getByRole('searchbox')).toHaveValue('Маяк');
    expect(screen.getByLabelText('Черновик')).not.toBeVisible();
  }
});

test('the registry receives focus on the document only after its project is visible',()=>{
  const docs=[{id:71, companyId:4, projectId:1, side:'customer', docType:'Чертёж', number:'Т-12'}];
  const onDocumentFocus=jest.fn(target=>expect(target).toBeVisible());
  const registry=intent=>(
    <RecordFocus.Provider value={[intent, jest.fn()]}>
      <div onFocusCapture={event=>{
        if (event.target.id==='project-document-71') onDocumentFocus(event.target);
      }}>
        {page({expandedProject:1,activeProjectTab:'📁 Реестр',ProjectDocumentsRegistryPanel,projectDocuments:docs,newProjectDoc:{}})}
      </div>
    </RecordFocus.Provider>
  );
  const {rerender}=render(registry(null));
  fireEvent.change(screen.getByLabelText('Найти объект'),{target:{value:'Маяк'}});
  expect(screen.getByText(/Чертёж № Т-12/)).not.toBeVisible();
  rerender(registry({recordType:'document',id:71,companyId:4,projectId:1}));
  expect(screen.getByText(/Чертёж № Т-12/)).toBeVisible();
  expect(onDocumentFocus).toHaveBeenCalledTimes(1);
});

describe('поиск договора бригады по номеру', () => {
  const brigadeSearchTarget = (item, brigadeContracts, rows, companyId) =>
    contractSearchTarget(item, {brigadeContracts}, rows, companyId);
  const hit = {recordType:'brigade_contract', id:14, companyId:4};
  const contract = {id:14, companyId:4, projectId:1};

  test('находит объект по сохранённой связи, в том числе для серверного результата без projectId', () => {
    for (const projectId of [1, '1', null]) {
      expect(brigadeSearchTarget({...hit, projectId}, [contract], projects, 4))
        .toEqual({...hit, projectId:1, showArchive:false});
    }
    expect(brigadeSearchTarget({...hit, projectId:2}, [contract], projects, 4)).toBeNull();
    expect(brigadeSearchTarget(hit, [contract], projects.slice(1), 4)).toBeNull();
    expect(brigadeSearchTarget(hit, [contract], projects, 8)).toBeNull();
    expect(brigadeSearchTarget(hit, [contract, {...contract,projectId:2}], projects, 4)).toBeNull();
    expect(brigadeSearchTarget(hit, [{...hit,projectName:'Северный'}], projects, 4)).toBeNull();
  });

  test('открывает договор в архиве, если объект завершён без гарантийных замечаний', () => {
    const archived = {...contract, projectId:3};
    const intent = brigadeSearchTarget(hit, [archived], projects, 4);
    expect(intent.showArchive).toBe(true);
    render(<RecordFocus.Provider value={[intent, jest.fn()]}>
      {page({expandedProject:intent.projectId, showArchive:intent.showArchive, activeProjectTab:'📁 Реестр',
        ProjectDocumentsRegistryPanel, brigadeContracts:[archived], newProjectDoc:{}})}
    </RecordFocus.Provider>);
    expect(screen.getByText('Сданный')).toBeVisible();
    expect(screen.queryByText('Северный')).toBeNull();
    expect(screen.getByText(/Договор бригады № БР-14/)).toHaveFocus();
  });

  test('снимает фильтр и фокусирует договор, а не документ с тем же ID', () => {
    const registry=intent=>(
      <RecordFocus.Provider value={[intent, jest.fn()]}>
        {page({expandedProject:1,activeProjectTab:'📁 Реестр',ProjectDocumentsRegistryPanel,
          projectDocuments:[{...contract,side:'customer',docType:'Чертёж',number:'Т-14'}],
          brigadeContracts:[contract], contracts:[{...contract,number:'И-14'}],newProjectDoc:{}})}
      </RecordFocus.Provider>
    );
    const {rerender}=render(registry(null));
    fireEvent.change(screen.getByLabelText('Найти объект'),{target:{value:'Маяк'}});
    expect(screen.getByText(/Договор бригады № БР-14/)).not.toBeVisible();
    rerender(registry(brigadeSearchTarget(hit, [contract], projects, 4)));
    const row=screen.getByText(/Договор бригады № БР-14/);
    expect(row).toBeVisible();
    expect(row).toHaveFocus();
    expect(screen.getByLabelText('Найти объект')).toHaveValue('');
  });
});

describe('поиск договора исполнителя', () => {
  const hit = {id:14, companyId:4, recordType:'contract', projectId:null};
  const contractor = {id:14, companyId:4, projectId:1, contractNumber:'И-14'};
  const sources = {contracts:[contractor], brigadeContracts:[{...contractor, projectId:3}]};

  test('одинаковые ID ведут в разные карточки по типу записи', () => {
    expect(contractSearchTarget(hit, sources, projects, 4)).toEqual({...hit, projectId:1, showArchive:false});
    const brigade = {...hit, recordType:'brigade_contract'};
    expect(contractSearchTarget(brigade, sources, projects, 4)).toEqual({...brigade, projectId:3, showArchive:true});
    expect(contractSearchTarget(hit, {...sources, contracts:[]}, projects, 4)).toBeNull();
    expect(contractSearchTarget(hit, sources, projects.slice(1), 4)).toBeNull();
    expect(contractSearchTarget(hit, sources, projects, 7)).toBeNull();
    expect(contractSearchTarget({...hit, recordType:'document'}, sources, projects, 4)).toBeNull();
    expect(contractSearchTarget({...hit, projectId:3}, sources, projects, 4)).toBeNull();
  });

  test.each([1, 3])('показывает в реестре объекта %i нужный договор даже при совпадении номеров', projectId => {
    const item = {...contractor, projectId};
    const intent = contractSearchTarget(hit, {contracts:[item]}, projects, 4);
    const registry = focus => (
      <RecordFocus.Provider value={[focus, jest.fn()]}>
        {page({expandedProject:projectId, activeProjectTab:'📁 Реестр', showArchive:intent.showArchive,
          ProjectDocumentsRegistryPanel, contracts:[item], brigadeContracts:[item], newProjectDoc:{},
          projectDocuments:[{...item, side:'customer', docType:'Чертёж', number:'И-14'}]})}
      </RecordFocus.Provider>
    );
    const {rerender} = render(registry(null));
    fireEvent.change(screen.getByLabelText('Найти объект'), {target:{value:'Маяк'}});
    expect(screen.getByText(/Договор исполнителя № И-14/)).not.toBeVisible();
    rerender(registry(intent));
    expect(screen.getByText(/Договор исполнителя № И-14/)).toBeVisible();
    expect(screen.getByText(/Договор исполнителя № И-14/)).toHaveFocus();
    expect(screen.getByText(/Договор бригады № И-14/)).not.toHaveFocus();
  });
});

describe('документ из поиска после изменения в другой сессии', () => {
  const intent = {recordType:'document', id:81, companyId:4, projectId:3, version:'2'};
  const item = {id:81, companyId:4, projectId:3, side:'customer', docType:'Чертёж',
    number:'Новый', contractVersion:2, archivedAt:'2026-02-05'};
  const documentRow = {name:/^Чертёж № Новый · версия 2/};
  const view = (refreshData, docs=[], hit=intent, scope=company(4)) => (
    <RecordFocus.Provider value={[hit, jest.fn()]}>
      {page({expandedProject:3, showArchive:true, activeProjectTab:'📁 Реестр', ProjectDocumentsRegistryPanel,
        newProjectDoc:{}, projectDocuments:docs, refreshData, companyContext:scope})}
    </RecordFocus.Provider>
  );

  test('один запрос реестра и фокус на полученной архивной версии без перезагрузки', () => {
    const refresh = jest.fn(() => new Promise(() => {}));
    const {rerender} = render(view(refresh));
    expect(refresh).toHaveBeenCalledWith('project-documents');
    rerender(view(refresh, [{...item, contractVersion:1, archivedAt:null}]));
    expect(screen.getByText(/Чертёж № Новый/)).not.toHaveFocus();
    rerender(view(refresh, [item]));
    expect(screen.getByRole('group', documentRow)).toHaveFocus();
    expect(refresh).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', {name:'Активные', pressed:false}));
    expect(screen.queryByRole('group', documentRow)).toBeNull();
  });

  test.each([null, '2026-02-05'])('поздний ответ не забирает фокус из нового поиска (архив: %s)', archivedAt => {
    const refresh = jest.fn(() => new Promise(() => {}));
    const screenWithSearch = (docs, hit) => (
      <><input aria-label="Поиск по компании"/>{view(refresh, docs, hit)}</>
    );
    const {rerender} = render(screenWithSearch([], intent));
    const search = screen.getByRole('textbox', {name:'Поиск по компании'});
    act(() => search.focus());
    fireEvent.change(search, {target:{value:'Другой запрос'}});
    const docs = [{...item, archivedAt}];
    rerender(screenWithSearch(docs, intent));
    expect(search).toHaveFocus();
    expect(screen.getByRole('button', {name:'Активные', pressed:true})).toBeVisible();

    // Новый выбор того же документа должен по-прежнему открывать его.
    rerender(screenWithSearch(docs, {...intent}));
    expect(screen.getByRole('group', documentRow)).toHaveFocus();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('при недоступной записи сообщает об этом, новый выбор повторяет чтение', async () => {
    const refresh = jest.fn().mockRejectedValue(new Error('offline'));
    const {rerender} = render(view(refresh));
    expect(await screen.findByText(/Документ не найден в доступном реестре/)).toBeVisible();
    rerender(view(refresh));
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender(view(refresh, [], {...intent}));
    expect(await screen.findByText(/Документ не найден в доступном реестре/)).toBeVisible();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  test.each([{...intent, companyId:8}, {...intent, projectId:1}, {...intent, id:0}, {...intent, recordType:'contract'}])(
    'не обновляет реестр по неподходящему переходу %#', hit => {
      const refresh = jest.fn();
      render(view(refresh, [], hit));
      expect(refresh).not.toHaveBeenCalled();
    });
  test('уведомление только с ID открывает архив своей записи без запроса реестра', () => {
    const refresh = jest.fn();
    const notice = {recordType:'document', id:81};
    const {rerender} = render(view(refresh, [], notice));
    rerender(view(refresh, [{...item, companyId:8}, {...item, projectId:1}], notice));
    expect(screen.queryByRole('group', documentRow)).toBeNull();
    rerender(view(refresh, [item], notice));
    expect(screen.getByRole('group', documentRow)).toHaveFocus();
    expect(refresh).not.toHaveBeenCalled();
  });

  test('при старой компании, отключённом участии и уже загруженном документе запроса нет', () => {
    const refresh = jest.fn();
    const {rerender} = render(view(refresh, [], intent, company(8)));
    rerender(view(refresh, [], intent, {...company(4), selectedCompany:{...company(4).selectedCompany, active:false}}));
    rerender(view(refresh, [item]));
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByRole('group', documentRow)).toHaveFocus();
  });
});
