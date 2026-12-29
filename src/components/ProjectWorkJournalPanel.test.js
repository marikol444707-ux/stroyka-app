import {fireEvent, render, screen, waitFor} from '@testing-library/react';

import ProjectWorkJournalPanel from './ProjectWorkJournalPanel';


const buildProps = (photoUrl, overrides = {}) => ({
  project: {id: 17, name: 'Лицей'},
  workJournal: [{
    id: 91,
    project: 'Лицей',
    date: '2026-07-11',
    masterName: 'Мастер',
    description: 'Штукатурка стен',
    quantity: 10,
    unit: 'м2',
    executionTotal: 12000,
    status: 'На проверке',
    photoUrl,
  }],
  workJournalPage: {},
  weatherLog: [],
  listSearch: '',
  setListSearch: jest.fn(),
  matchSearch: () => true,
  setShowJournalTableModal: jest.fn(),
  showPreview: jest.fn(),
  buildJPRContent: jest.fn(),
  showKS2: jest.fn(),
  setEditingJournal: jest.fn(),
  getActStatusForJournal: jest.fn(),
  setEditingAct: jest.fn(),
  openConfirmModal: jest.fn(),
  setRejectingEntry: jest.fn(),
  fileSrc: value => 'https://api.test' + value,
  setShowPhotoModal: jest.fn(),
  C: {
    accent: '#2563eb',
    bg: '#f8fafc',
    border: '#e2e8f0',
    danger: '#dc2626',
    success: '#15803d',
    text: '#0f172a',
    textMuted: '#64748b',
    textSec: '#475569',
  },
  inp: {},
  btnB: {},
  btnG: {},
  btnGr: {},
  btnR: {},
  badge: () => ({}),
  ...overrides,
});


describe('ProjectWorkJournalPanel object identity', () => {
  const row = (id, description, extra = {}) => ({
    id,
    companyId: 4,
    project: 'Лицей',
    date: '2026-07-11',
    masterName: 'Мастер',
    description,
    quantity: 1,
    unit: 'м2',
    status: 'На проверке',
    ...extra,
  });

  it('does not mix same-named objects and keeps a report after rename', async () => {
    const renamed = { id: 17, companyId: 4, name: 'Новый лицей' };
    const projects = [renamed, { id: 18, companyId: 4, name: 'Лицей' }, { id: 19, companyId: 4, name: 'Лицей' }];
    const loadWorkJournalPage = jest.fn();
    render(<ProjectWorkJournalPanel {...buildProps('', {
      project: renamed,
      projects,
      workJournal: [
        row(1, 'Свой отчёт', { projectId: 17, project: 'Старое имя' }),
        row(2, 'Чужой отчёт', { projectId: 18 }),
        row(3, 'Старый без номера', { project: 'Лицей' }),
        row(4, 'Чужая компания', { projectId: 17, companyId: 9, project: 'Новый лицей' }),
      ],
      loadWorkJournalPage,
    })} />);

    expect(screen.getByText('Свой отчёт')).toBeTruthy();
    expect(screen.getByText('На проверке: 1')).toBeInTheDocument();
    expect(screen.queryByText('Чужой отчёт')).toBeNull();
    expect(screen.queryByText('Старый без номера')).toBeNull();
    expect(screen.queryByText('Чужая компания')).toBeNull();
    await waitFor(() => expect(loadWorkJournalPage).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 17,
      projectName: 'Новый лицей',
      offset: 0,
    })));
  });

  it('shows that a confirmed journal volume is already included in an act', () => {
    render(<ProjectWorkJournalPanel {...buildProps('', {
      workJournal: [{
        id: 91, project: 'Лицей', date: '2026-07-11', masterName: 'Мастер',
        description: 'Штукатурка стен', quantity: 10, unit: 'м2', executionTotal: 12000,
        status: 'Подтверждено',
      }],
      interimActs: [{ id: 15, status: 'Новый', workJournalIds: [91] }],
    })} />);
    expect(screen.getByText('В акте №15')).toBeTruthy();
  });
});

describe('ProjectWorkJournalPanel protected photo preview', () => {
  const originalFetch = global.fetch;
  const originalCreateObjectUrl = global.URL.createObjectURL;
  const originalRevokeObjectUrl = global.URL.revokeObjectURL;

  beforeEach(() => {
    global.fetch = jest.fn();
    global.URL.createObjectURL = jest.fn(() => 'blob:work-journal-photo');
    global.URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalCreateObjectUrl) global.URL.createObjectURL = originalCreateObjectUrl;
    else delete global.URL.createObjectURL;
    if (originalRevokeObjectUrl) global.URL.revokeObjectURL = originalRevokeObjectUrl;
    else delete global.URL.revokeObjectURL;
  });

  it('loads a protected ЖПР photo and opens the resolved Blob URL', async () => {
    const blob = new Blob(['protected-photo'], {type: 'image/png'});
    global.fetch.mockResolvedValue({ok: true, blob: async () => blob});
    const props = buildProps('/tenant-files/51/content');
    const {unmount} = render(<ProjectWorkJournalPanel {...props}/>);

    expect(screen.getByLabelText('Фото ЖПР загружается')).toBeInTheDocument();
    const image = await screen.findByRole('img', {name: 'Фото к записи ЖПР'});
    expect(image).toHaveAttribute('src', 'blob:work-journal-photo');
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api.test/tenant-files/51/content',
      expect.objectContaining({credentials: 'include'}),
    );

    fireEvent.click(image);
    expect(props.setShowPhotoModal).toHaveBeenCalledWith('blob:work-journal-photo');
    expect(props.setEditingJournal).not.toHaveBeenCalled();

    unmount();
    expect(global.URL.revokeObjectURL).toHaveBeenCalledWith('blob:work-journal-photo');
  });

  it('fails closed when a protected ЖПР photo is forbidden', async () => {
    global.fetch.mockResolvedValue({ok: false, status: 403});
    const props = buildProps('/tenant-files/52/content');
    render(<ProjectWorkJournalPanel {...props}/>);

    await waitFor(() => expect(screen.getByLabelText('Фото ЖПР недоступно')).toBeInTheDocument());
    expect(screen.queryByRole('img', {name: 'Фото к записи ЖПР'})).not.toBeInTheDocument();
    expect(props.setShowPhotoModal).not.toHaveBeenCalled();
  });

  it('keeps a compatibility ЖПР photo direct without a Blob request', () => {
    const props = buildProps('/uploads/company-1/work-journal/photo.png');
    render(<ProjectWorkJournalPanel {...props}/>);

    const image = screen.getByRole('img', {name: 'Фото к записи ЖПР'});
    expect(image).toHaveAttribute('src', 'https://api.test/uploads/company-1/work-journal/photo.png');
    expect(global.fetch).not.toHaveBeenCalled();

    fireEvent.click(image);
    expect(props.setShowPhotoModal).toHaveBeenCalledWith('https://api.test/uploads/company-1/work-journal/photo.png');
    expect(props.setEditingJournal).not.toHaveBeenCalled();
  });

  it('opens the printable journal with the exact project identity', () => {
    const project = {id: 17, companyId: 4, name: 'Лицей'};
    const props = buildProps('', {project});
    render(<ProjectWorkJournalPanel {...props}/>);

    fireEvent.click(screen.getByRole('button', {name: /Таблица КС-6а/}));
    expect(props.setShowJournalTableModal).toHaveBeenCalledWith(project);
    fireEvent.click(screen.getByRole('button', {name: /^ЖПР$/}));
    expect(props.showPreview).toHaveBeenCalledWith(expect.any(Function), 'ЖПР — Лицей', project);
    const profile={companyId:4,fullName:'ООО Подрядчик',inn:'1234567890'};
    props.showPreview.mock.calls[0][0](profile);
    expect(props.buildJPRContent).toHaveBeenCalledWith(project, profile);
  });
});


describe('leadership review of master reports', () => {
  const {createAppRoleRuntime} = require('../features/app-shell/appShellSelectors');
  test.each(['директор', 'зам_директора'])('%s sees the master report and an explicit acceptance action', role => {
    const user = {id: 7, role};
    const roles = createAppRoleRuntime({user});
    const props = buildProps('', {user, canConfirm: roles.isProrab(), showCustomerTotals: true});
    render(<ProjectWorkJournalPanel {...props}/>);
    expect(screen.getByText('👷 Мастер')).toBeInTheDocument();
    expect(screen.getByText('Штукатурка стен')).toBeInTheDocument();
    expect(screen.getByText('10 м2')).toBeInTheDocument();
    const accept = screen.getByRole('button', {name: 'Принять', exact: true});
    expect(accept).toHaveTextContent('Принять');
    fireEvent.click(accept);
    expect(props.openConfirmModal).toHaveBeenCalledWith(props.workJournal[0]);
    expect(props.setEditingJournal).not.toHaveBeenCalled();
  });
  test.each(['мастер','бухгалтер'])('%s cannot confirm from the review panel', role => {
    const roles = createAppRoleRuntime({user: {role}});
    render(<ProjectWorkJournalPanel {...buildProps('', {canConfirm: roles.isProrab()})}/>);
    expect(screen.queryByTitle('Принять (можно пересчитать)')).not.toBeInTheDocument();
  });
});

test('shows the pending count from loaded journal rows, not the filtered list or a server total', () => {
  const common = {project:'Лицей', date:'2026-07-11', masterName:'Мастер', quantity:1, unit:'м2'};
  render(<ProjectWorkJournalPanel {...buildProps('', {
    workJournal: [
      {...common, id:1, description:'Ожидает проверки', status:'На проверке'},
      {...common, id:2, description:'Автоматическая запись', status:'Автоматически из сметы'},
      {...common, id:3, description:'Без статуса'},
      {...common, id:4, description:'Подтверждённая запись', status:'Подтверждено'},
      {...common, id:5, description:'Отклонённая запись', status:'Отклонено'},
      {...common, id:6, project:'Другой объект', status:'На проверке'},
    ],
    listSearch:'не найдено', matchSearch:() => false,
    relatedJournals:<span>Связанные журналы</span>,
  })}/>);
  expect(screen.getByText('На проверке: 3')).toBeInTheDocument();
  expect(screen.getByText(/в загруженных записях \(5\)/)).toBeInTheDocument();
  expect(screen.getByText('Связанные журналы')).toBeInTheDocument();
});


test('Russian period filters keep the ISO server query and do not request invalid dates', async () => {
 const loadWorkJournalPage=jest.fn();
 render(<ProjectWorkJournalPanel {...buildProps('',{loadWorkJournalPage})}/>);
 await waitFor(()=>expect(loadWorkJournalPage).toHaveBeenCalled());
 fireEvent.change(screen.getByLabelText('Период с'),{target:{value:'12.07.2026'}});
 await waitFor(()=>expect(loadWorkJournalPage).toHaveBeenLastCalledWith(expect.objectContaining({projectId:17,dateFrom:'2026-07-12',dateTo:''})));
 expect(screen.queryByText('Штукатурка стен')).toBeNull();
 const before=loadWorkJournalPage.mock.calls.length;
 fireEvent.change(screen.getByLabelText('Период с'),{target:{value:'31.02.2026'}});
 expect(loadWorkJournalPage).toHaveBeenCalledTimes(before);
 expect(screen.queryByText('Штукатурка стен')).toBeNull();
 fireEvent.change(screen.getByLabelText('Период с'),{target:{value:''}});
 await waitFor(()=>expect(loadWorkJournalPage).toHaveBeenLastCalledWith(expect.objectContaining({dateFrom:''})));
 expect(screen.getByText('Штукатурка стен')).toBeInTheDocument();
});

test('даты групп ЖПР читаются по-русски, а порядок и погода сохраняют исходный день', () => {
  const props = buildProps('');
  const row = props.workJournal[0];
  render(<ProjectWorkJournalPanel {...props}
    workJournal={[
      {...row, id:1, date:'2026-12-31'},
      {...row, id:2, date:'2027-01-01'},
      {...row, id:3, date:'2027-01-01', masterName:'Второй мастер'},
    ]}
    weatherLog={[{projectId:17, date:'2027-01-01', condition:'Снег', temperature:-2}]}
  />);

  const dates = screen.getAllByText(/^\d{2}\.\d{2}\.\d{4}$/);
  expect(dates.map(el => el.textContent)).toEqual(['01.01.2027', '31.12.2026']);
  expect(dates[0].parentElement).toHaveTextContent('Снег -2°C');
  expect(screen.getByText(/Второй мастер/)).toBeVisible();
  expect(screen.queryByText(/^\d{4}-\d{2}-\d{2}$/)).not.toBeInTheDocument();
});
