import {fireEvent, render, screen, within} from '@testing-library/react';

import SystemOwnerCabinet from './SystemOwnerCabinet';

const colors = {
  bg: '#101828', bgWhite: '#fff', card: '#1d2939', text: '#fff', textSec: '#d0d5dd',
  textMuted: '#98a2b3', accent: '#f60', success: '#0a6', successLight: '#e8fff7',
  successBorder: '#0a6', warning: '#b70', warningLight: '#fff7e0', warningBorder: '#b70',
  danger: '#d22', dangerLight: '#fff0f0', dangerBorder: '#d22', info: '#2684ff',
  infoLight: '#eef6ff', infoBorder: '#2684ff', border: '#344054',
};

const company = {
  id: 42, name: 'Учебная компания', platform_account_id: 9, active: true,
  projects_count: 1, total_paid: 0, users_by_role: [], users_count: 0, users_active_count: 0,
};

function renderCabinet() {
  global.fetch = jest.fn(async (url, options = {}) => {
    const path = String(url);
    if (path.includes('/system/companies/42/projects')) {
      return {ok: true, json: async () => [{id: 7, name: 'Учебный объект'}]};
    }
    if (options.method === 'POST' && path.includes('/system/client-users/invite')) {
      return {ok: true, json: async () => ({
        ok: true, code: 'MASTER01', role: 'мастер', roleLabel: 'Мастер', companyName: 'Учебная компания',
        assignedProjects: ['Учебный объект'],
      })};
    }
    if (path.includes('/system/companies')) return {ok: true, json: async () => [company]};
    if (path.includes('/system/client-users')) return {ok: true, json: async () => []};
    return {ok: true, json: async () => (path.includes('/system/dashboard') ? {} : [])};
  });
  return render(
    <SystemOwnerCabinet
      user={{id: 1, name: 'Владелец', role: 'system_owner'}}
      setUser={jest.fn()}
      C={colors}
      card={{}}
      btnO={{}}
      btnG={{}}
      btnGr={{}}
      btnR={{}}
      inp={{}}
      badge={() => ({})}
      API=""
    />,
  );
}

describe('SystemOwnerCabinet client invitation objects', () => {
  const originalAlert = window.alert;

  beforeEach(() => {
    window.alert = jest.fn();
  });

  afterEach(() => {
    window.alert = originalAlert;
  });

  async function openInvite() {
    renderCabinet();
    fireEvent.click(screen.getByRole('button', {name: /Пользователи клиентов/}));
    fireEvent.click(screen.getByRole('button', {name: '+ Пригласить'}));
    const companySelect = await screen.findByLabelText('Компания приглашения');
    expect(await within(companySelect).findByRole('option', {name: 'Учебная компания'})).toBeInTheDocument();
  }

  test('master invitation selects an object of the chosen company', async () => {
    await openInvite();
    fireEvent.change(screen.getByLabelText('Компания приглашения'), {target: {value: '42'}});
    fireEvent.change(screen.getByLabelText('Роль приглашения'), {target: {value: 'мастер'}});
    expect(await screen.findByRole('checkbox', {name: 'Учебный объект'})).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', {name: 'Объект другой компании'})).not.toBeInTheDocument();
    const projectsCall = global.fetch.mock.calls.find(([url]) => String(url).includes('/system/companies/42/projects'));
    expect(projectsCall).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', {name: 'Учебный объект'}));
    fireEvent.click(screen.getByRole('button', {name: '+ Создать приглашение'}));
    const post = global.fetch.mock.calls.find(([, options]) => options && options.method === 'POST');
    expect(JSON.parse(post[1].body)).toEqual(expect.objectContaining({
      role: 'мастер', companyId: '42', projectIds: [7],
    }));
    expect(await screen.findByText(/MASTER01/)).toBeInTheDocument();
  });

  test.each(['снабженец', 'кладовщик'])('invitation of %s offers objects of the chosen company', async (role) => {
    await openInvite();
    fireEvent.change(screen.getByLabelText('Компания приглашения'), {target: {value: '42'}});
    fireEvent.change(screen.getByLabelText('Роль приглашения'), {target: {value: role}});
    expect(await screen.findByRole('checkbox', {name: 'Учебный объект'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', {name: 'Учебный объект'}));
    fireEvent.click(screen.getByRole('button', {name: '+ Создать приглашение'}));
    const post = global.fetch.mock.calls.find(([, options]) => options && options.method === 'POST');
    expect(JSON.parse(post[1].body)).toEqual(expect.objectContaining({
      role, companyId: '42', projectIds: [7],
    }));
  });

  test('creating a master invitation without an object is stopped in the form', async () => {
    await openInvite();
    fireEvent.change(screen.getByLabelText('Компания приглашения'), {target: {value: '42'}});
    fireEvent.change(screen.getByLabelText('Роль приглашения'), {target: {value: 'мастер'}});
    await screen.findByRole('checkbox', {name: 'Учебный объект'});
    fireEvent.click(screen.getByRole('button', {name: '+ Создать приглашение'}));
    expect(window.alert).toHaveBeenCalledWith('Назначьте хотя бы один объект');
    expect(global.fetch.mock.calls.some(([, options]) => options && options.method === 'POST')).toBe(false);
  });
});
