import { fireEvent, render, screen, within } from '@testing-library/react';
import CrmPage from './CrmPage';
import { businessDate } from '../../utils/moscowTime';

const crmColors = {
  accent: '#06715c', accentLight: '#e8f5f1', accentBorder: '#b7ddd3',
  bg: '#fff', border: '#ddd', danger: '#b42318', dangerLight: '#fee4e2', dangerBorder: '#fecdca',
  success: '#067647', successLight: '#ecfdf3', successBorder: '#abefc6',
  warning: '#b54708', warningLight: '#fffaeb', warningBorder: '#fedf89',
  text: '#101828', textSec: '#475467', textMuted: '#667085',
};

test('shows a direct comparison action for a public-site lead', () => {
  const comparisonUrl = 'https://stroyka26.pro/?project=H1-02&compare=H1-01%2CH1-02#projects';
  render(
    <CrmPage
      API=""
      C={{
        accent: '#06715c', accentLight: '#e8f5f1', accentBorder: '#b7ddd3',
        bg: '#fff', border: '#ddd', danger: '#b42318', dangerLight: '#fee4e2', dangerBorder: '#fecdca',
        success: '#067647', successLight: '#ecfdf3', successBorder: '#abefc6',
        warning: '#b54708', warningLight: '#fffaeb', warningBorder: '#fedf89',
        text: '#101828', textSec: '#475467', textMuted: '#667085',
      }}
      CRM_STAGES={['Новый']}
      btnG={{}}
      btnB={{}}
      btnO={{}}
      btnR={{}}
      card={{}}
      leads={[{
        id: 1,
        name: 'Заявка с сайта',
        leadType: 'Клиент',
        stage: 'Новый',
        notes: `Ссылка на сравнение: ${comparisonUrl}`,
      }]}
      newLead={{}}
      inp={{}}
      setEditingItem={jest.fn()}
      setLeads={jest.fn()}
      setNewLead={jest.fn()}
      setShowForm={jest.fn()}
      showForm={false}
      isMobile
    />,
  );

  expect(screen.getByRole('link', { name: 'Открыть сравнение' })).toHaveAttribute('href', comparisonUrl);
});

test('заказчики are a tab inside CRM and stay hidden without that access', () => {
  const { rerender } = render(
    <CrmPage
      API=""
      C={crmColors}
      CRM_STAGES={['Новый']}
      btnG={{}}
      btnB={{}}
      btnO={{}}
      btnR={{}}
      card={{}}
      leads={[{ id: 1, name: 'Заявка', stage: 'Новый', leadType: 'Клиент' }]}
      newLead={{}}
      inp={{}}
      setEditingItem={jest.fn()}
      setLeads={jest.fn()}
      setNewLead={jest.fn()}
      setShowForm={jest.fn()}
      showForm={false}
      clients={[{ id: 3, name: 'ООО Заказчик', phone: '', email: '' }]}
      projects={[]}
      matchSearch={() => true}
      showClientsTab
    />,
  );
  expect(screen.getByRole('tab', { name: 'Заявки' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Заказчики' }));
  expect(screen.getByText('ООО Заказчик')).toBeInTheDocument();
  rerender(
    <CrmPage
      API=""
      C={crmColors}
      CRM_STAGES={['Новый']}
      btnG={{}}
      btnB={{}}
      btnO={{}}
      btnR={{}}
      card={{}}
      leads={[{ id: 1, name: 'Заявка', stage: 'Новый', leadType: 'Клиент' }]}
      newLead={{}}
      inp={{}}
      setEditingItem={jest.fn()}
      setLeads={jest.fn()}
      setNewLead={jest.fn()}
      setShowForm={jest.fn()}
      showForm={false}
      showClientsTab={false}
    />,
  );
  expect(screen.queryByRole('tab', { name: 'Заказчики' })).not.toBeInTheDocument();
});

test('filters the lead list by the readable ad source and shows a count', () => {
  render(
    <CrmPage
      API=""
      C={{
        accent: '#06715c', accentLight: '#e8f5f1', accentBorder: '#b7ddd3',
        bg: '#fff', border: '#ddd', danger: '#b42318', dangerLight: '#fee4e2', dangerBorder: '#fecdca',
        success: '#067647', successLight: '#ecfdf3', successBorder: '#abefc6',
        warning: '#b54708', warningLight: '#fffaeb', warningBorder: '#fedf89',
        text: '#101828', textSec: '#475467', textMuted: '#667085',
      }}
      CRM_STAGES={['Новый']}
      btnG={{}}
      btnB={{}}
      btnO={{}}
      btnR={{}}
      card={{}}
      leads={[
        { id: 1, name: 'Из Нетипичного', leadType: 'Клиент', stage: 'Новый', createdBy: 'Сайт', createdAt: new Date().toISOString(), source: 'Сайт / Нетипичный Ставрополь' },
        { id: 2, name: 'Из Блокнота', leadType: 'Клиент', stage: 'Новый', createdBy: 'Сайт', createdAt: new Date().toISOString(), source: 'Сайт / Блокнот' },
      ]}
      newLead={{}}
      inp={{}}
      setEditingItem={jest.fn()}
      setLeads={jest.fn()}
      setNewLead={jest.fn()}
      setShowForm={jest.fn()}
      showForm={false}
      isMobile
    />,
  );

  expect(screen.getByText('Нетипичный Ставрополь')).toBeInTheDocument();
  expect(screen.getByText('Блокнот')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Источник'), { target: { value: 'Сайт / Блокнот' } });
  expect(screen.getByText('Из Блокнота')).toBeInTheDocument();
  expect(screen.queryByText('Из Нетипичного')).not.toBeInTheDocument();
});

const colors = {
  accent: '#06715c', accentLight: '#e8f5f1', accentBorder: '#b7ddd3',
  bg: '#fff', border: '#ddd', danger: '#b42318', dangerLight: '#fee4e2', dangerBorder: '#fecdca',
  success: '#067647', successLight: '#ecfdf3', successBorder: '#abefc6',
  warning: '#b54708', warningLight: '#fffaeb', warningBorder: '#fedf89',
  text: '#101828', textSec: '#475467', textMuted: '#667085',
};

test('object creation uses a dialog and keeps the object-limit error', async () => {
  const prompt = jest.spyOn(window, 'prompt').mockImplementation(() => 'не должно');
  const createProjectFromLead = jest.fn().mockResolvedValue({
    error: 'Достигнут лимит активных объектов компании. Обратитесь к владельцу платформы для изменения тарифа.',
  });
  render(
    <CrmPage
      API=""
      C={colors}
      CRM_STAGES={['Новый', 'Передан в объект']}
      btnG={{}}
      btnB={{}}
      btnO={{}}
      btnR={{}}
      card={{}}
      leads={[{ id: 1, name: 'Дом на холме', leadType: 'Клиент', stage: 'Новый' }]}
      newLead={{ stage: 'Новый' }}
      inp={{}}
      setEditingItem={jest.fn()}
      setLeads={jest.fn()}
      setNewLead={jest.fn()}
      setShowForm={jest.fn()}
      showForm
      isMobile
      createProjectFromLead={createProjectFromLead}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: /В объект/ }));
  expect(prompt).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: 'Название объекта' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Создать объект' }));
  const dialog = screen.getByRole('dialog', { name: 'Название объекта' });
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('лимит активных объектов');
  expect(dialog).toBeInTheDocument();

  const stage = screen.getAllByRole('combobox').find(node => [...node.options].some(option => option.textContent === 'Передан в объект'));
  fireEvent.change(stage, { target: { value: 'Передан в объект' } });
  expect(screen.getAllByRole('alert').some(node => node.textContent.includes('привязки объекта'))).toBe(true);
  prompt.mockRestore();
});

test('shows today queue, possible orders separately and saved deal fields', async () => {
  const today = businessDate();
  const lead = {
    id: 4, name: 'Иван', stage: 'Договор', leadType: 'Клиент',
    responsibleName: 'Анна', nextContactAt: today, budget: 1500000,
    createdBy: 'Сайт', createdAt: today, source: 'Сайт', projectId: 47,
  };
  const original = global.fetch;
  global.fetch = jest.fn(async url => ({
    ok: true,
    json: async () => String(url).includes('/details')
      ? { documents: [], tasks: [], stageHistory: [{ id: 1, fromStage: 'Новый', toStage: 'Договор', changedBy: 'Анна' }] }
      : String(url).endsWith('/access') ? { enabled: true } : [],
  }));
  try {
    render(
      <CrmPage
        API="/api"
        C={crmColors}
        CRM_STAGES={['Новый', 'Договор']}
        btnG={{}} btnB={{}} btnO={{}} btnR={{}} card={{}} inp={{}}
        leads={[lead]}
        newLead={lead}
        editingItem={lead}
        setEditingItem={jest.fn()} setLeads={jest.fn()} setNewLead={jest.fn()} setShowForm={jest.fn()}
        showForm
      />,
    );
    expect(screen.getByRole('button', { name: /Ждут ответа сегодня: 1/ })).toBeInTheDocument();
    expect(screen.getByText('Ответственный: Анна')).toBeInTheDocument();
    expect(screen.getByText(/Предварительная оценка:/)).toBeInTheDocument();
    expect(screen.getByText('Связанный объект #47')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть' }));
    expect(await screen.findByText(/Новый → Договор/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Возможные заказы' }));
    expect(await screen.findByRole('region', { name: 'Кандидаты заказов' })).toBeInTheDocument();
    expect(screen.queryByText('Иван')).not.toBeInTheDocument();
  } finally {
    global.fetch = original;
  }
});

test('открывает задачи заявки на одном домене с API', async () => {
  const original = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ tasks: [{ id: 3, title: 'Тестовый звонок', dueDate: '2027-02-05' }] }) }));
  try {
    render(<CrmPage API="" C={crmColors} CRM_STAGES={['Новый']} leads={[{id: 1, name: 'Участок', stage: 'Новый'}]}
      btnG={{}} btnB={{}} btnO={{}} btnR={{}} card={{}} inp={{}} newLead={{id: 1, name: 'Участок'}} isMobile editingItem={{id: 1}} showForm
      setEditingItem={jest.fn()} setNewLead={jest.fn()} setShowForm={jest.fn()} setLeads={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', {name:'Открыть'}));
    expect(global.fetch).toHaveBeenCalledWith('/crm/leads/1/details');
    expect(await screen.findByText('05.02.2027')).toBeVisible();
  } finally { global.fetch = original; }
});

test.each([false, true])('CRM opens leads without the procurement feed or JEV requests (mobile %s)', isMobile => {
  const original = global.fetch;
  const originalWidth = window.innerWidth;
  window.innerWidth = isMobile ? 390 : 1440;
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({enabled: true})}));
  try {
    render(<CrmPage API="/api" C={crmColors} CRM_STAGES={['Новый']} isMobile={isMobile}
      btnG={{}} btnB={{}} btnO={{}} btnR={{}} card={{}} inp={{}} newLead={{}}
      leads={[{id: 1, name: 'Новая школа', stage: 'Новый', leadType: 'Клиент'}]}
      setEditingItem={jest.fn()} setLeads={jest.fn()} setNewLead={jest.fn()} setShowForm={jest.fn()}
      showClientsTab clients={[]} projects={[]} />);
    expect(screen.getByRole('button', {name: /Новая заявка/})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', {name: 'Заказчики'}));
    fireEvent.click(screen.getByRole('tab', {name: 'Заявки'}));
    expect(screen.getByText('Новая школа')).toBeInTheDocument();
    expect(screen.queryByRole('region', {name: 'Кандидаты заказов'})).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Возможные заказы'})).toBeInTheDocument();
    expect(screen.queryByText(/поиск коммерческих заказов|импорт отчёта JEV/i)).not.toBeInTheDocument();
    expect(global.fetch.mock.calls.filter(([url]) => String(url).includes('/crm/job-candidates'))).toHaveLength(0);
  } finally {
    window.innerWidth = originalWidth;
    global.fetch = original;
  }
});

test('customer invitation uses the linked lead project on mobile and shows its confirmed name', async () => {
  const original = global.fetch;
  const client={id:11, name:'Учебный заказчик',stage:'Договор',leadType:'Клиент',projectId:47};
  global.fetch=jest.fn(async url=>({ok:true,json:async()=>url.endsWith('/create-invite')
    ? {invite:{project_name:'Корпус Б'},link:'/?invite=example'} : [client]}));
  try {
    render(<CrmPage API="" C={crmColors} CRM_STAGES={['Новый','Договор']} leads={[client]}
      btnG={{}} btnB={{}} btnO={{}} btnR={{}} card={{}} inp={{}} newLead={client}
      editingItem={client} isMobile showForm setLeads={jest.fn()} setShowForm={jest.fn()}
      setEditingItem={jest.fn()} setNewLead={jest.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Создать приглашение'}));
    expect(await screen.findByText('Объект — Корпус Б')).toBeInTheDocument();
    const [,req]=global.fetch.mock.calls.find(([url])=>url==='/crm/leads/11/create-invite');
    expect(JSON.parse(req.body)).toMatchObject({role:'заказчик',projectId:47});
  } finally {global.fetch=original;}
});

test.each([false,true])('CRM deletion needs explicit confirmation of the selected lead, compact=%s', async isMobile => {
  const deleteLead=jest.fn().mockResolvedValue({error:'Удаление запрещено'});
  const lead={id:13,name:'Стройка',stage:'Новый',leadType:'Клиент'};
  render(<CrmPage API="" C={crmColors} CRM_STAGES={['Новый']} leads={[lead]} newLead={{}}
    btnG={{}} btnB={{}} btnR={{}} btnO={{}} card={{}} isMobile={isMobile} deleteLead={deleteLead}/>);
  const remove=()=>fireEvent.click(screen.getByRole('button',{name:'Удалить заявку Стройка'}));
  remove();
  expect(deleteLead).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Отмена'}));
  expect(deleteLead).not.toHaveBeenCalled();
  remove();
  fireEvent.click(screen.getByRole('button',{name:'Да, удалить'}));
  expect(deleteLead).toHaveBeenCalledWith(13);
  expect(await screen.findByText('Удаление запрещено')).toBeInTheDocument();
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));

test.each([false, true])('в CRM даты читаются по-русски, время и значение для ввода сохранены, mobile=%s', async isMobile => {
  const lead = {id: 7, name: 'Сделка', stage: 'Новый', budget: 1200, createdAt: '2026-12-25T22:00:00Z', nextContactAt: '2027-01-03'};
  const previous = global.fetch;
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({
    documents: [{id: 8, number: 'К-1', docDate: '2026-12-26'}],
    tasks: [{id: 9, title: 'Осмотр', dueDate: '2026-12-31', assignedTo: 'Менеджер'}],
    stageHistory: [{id: 10, toStage: 'Новый', changedAt: '2026-12-27T11:05:00+03:00'}],
  })}));
  try {
    render(<CrmPage API="" C={crmColors} CRM_STAGES={['Новый']} isMobile={isMobile} managerDay
      btnG={{}} btnB={{}} btnO={{}} btnR={{}} card={{}} inp={{}}
      leads={[lead, {id: 11, name: 'Запрос', stage: 'Новый', nextTaskDueDate: '2027-01-04'}]}
      newLead={lead} editingItem={lead} showForm
      setEditingItem={jest.fn()} setNewLead={jest.fn()} setShowForm={jest.fn()} />);
    expect(screen.getByText(/ · 25\.12\.2026$/)).toBeVisible();
    expect(screen.getByText('Следующий контакт: 03.01.2027')).toBeVisible();
    expect(screen.getByText('Ближайшая задача: 04.01.2027')).toBeVisible();
    expect(screen.getByLabelText('Следующий контакт')).toHaveValue('2027-01-03');
    fireEvent.click(screen.getAllByRole('button', {name: 'Открыть'})[0]);
    expect(await screen.findByText('К-1 · 26.12.2026')).toBeVisible();
    expect(screen.getByText('31.12.2026 · Менеджер')).toBeVisible();
    expect(screen.getByText(/Новый · 27\.12\.2026 11:05/)).toBeVisible();
  } finally {
    global.fetch = previous;
  }
});
