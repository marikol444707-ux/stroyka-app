import { fireEvent, render, screen, within } from '@testing-library/react';
import CrmPage from './CrmPage';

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

test('открывает задачи заявки на одном домене с API', async () => {
  const original = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ tasks: [{ id: 3, title: 'Тестовый звонок' }] }) }));
  try {
    render(<CrmPage API="" C={crmColors} CRM_STAGES={['Новый']} leads={[{id: 1, name: 'Участок', stage: 'Новый'}]}
      btnG={{}} btnB={{}} btnO={{}} btnR={{}} card={{}} inp={{}} newLead={{}} isMobile
      setEditingItem={jest.fn()} setNewLead={jest.fn()} setShowForm={jest.fn()} setLeads={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', {name:'Открыть'}));
    expect(global.fetch).toHaveBeenCalledWith('/crm/leads/1/details');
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
    expect(screen.queryByText(/поиск коммерческих заказов|импорт отчёта JEV/i)).not.toBeInTheDocument();
    expect(global.fetch.mock.calls.filter(([url]) => String(url).includes('/crm/job-candidates'))).toHaveLength(0);
  } finally {
    window.innerWidth = originalWidth;
    global.fetch = original;
  }
});
