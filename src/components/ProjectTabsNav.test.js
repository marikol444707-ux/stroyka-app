import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import ProjectTabsNav, { projectTabGroupsForRole } from './ProjectTabsNav';

const mapEnabled = process.env.REACT_APP_FEATURE_DIRECTOR_MAP !== 'false';
const planningTabs = mapEnabled ? ['Карта руководителя'] : ['График', 'Этапы'];
const internalPlanning = mapEnabled ? ['График', 'Этапы'] : [];
const commonTabs = [
  'Общее', 'Запуск объекта', ...planningTabs, 'ИИ-контроль', 'Проект / Обмеры',
  'Помещения', 'Материалы', 'Производство работ', 'АОСР', 'Входной контроль',
  'Кабельная продукция', 'Журнал ТБ', 'Предписания', 'Чат', '📁 Реестр', '✉️ Переписка',
  'Акты технадзора', 'Замечания ГСН', 'Гарантия', 'Смета', 'Изменения к смете',
  'Сверки смет', 'Чек-листы',
];
const financeTabs = ['Финансы'];
const statements = ['КС-2', 'КС-3'];

test.each([
  ['директор', ['Расчёт с бригадой', 'Сверка ЖПР', ...financeTabs, ...statements], false],
  ['зам_директора', ['Сверка ЖПР', ...financeTabs], false],
  ['бухгалтер', ['Расчёт с бригадой', 'Сверка ЖПР', ...financeTabs, ...statements], false],
  ['сметчик', ['Расчёт с бригадой', 'Сверка ЖПР', ...financeTabs, ...statements], false],
  ['главный_инженер', ['Сверка ЖПР', 'Погода'], true],
  ['прораб', ['Расчёт с бригадой', 'Сверка ЖПР', 'Погода'], true],
])('retains existing operational tabs without the duplicate journal hub for %s', (role, extras, siteRole) => {
  const groups = projectTabGroupsForRole(role);
  expect(groups.map(group => group.label)).toEqual([
    'Обзор', 'Работы', 'Материалы', 'Документы', ...(siteRole ? [] : ['Деньги']),
  ]);
  const visible = groups.flatMap(group => group.tabs);
  expect([...visible].sort()).toEqual([...commonTabs, ...extras].sort());
  expect(groups.flatMap(group => group.hiddenTabs || []).sort()).toEqual(
    [...internalPlanning, ...(siteRole ? [] : ['Погода'])].sort(),
  );
  expect(new Set(groups.flatMap(group => [...group.tabs, ...(group.hiddenTabs || [])])).size)
    .toBe(visible.length + internalPlanning.length + (siteRole ? 0 : 1));
});

test('groups the existing project operations by work area', () => {
  const groups = projectTabGroupsForRole('директор');
  expect(groups.find(group => group.id === 'object').tabs).toEqual([
    'Общее', 'Запуск объекта', ...planningTabs, 'ИИ-контроль', 'Чат',
  ]);
  expect(groups.find(group => group.id === 'work').tabs).toEqual(expect.arrayContaining([
    'Смета', 'Проект / Обмеры', 'Помещения', 'Расчёт с бригадой', 'Изменения к смете',
    'Чек-листы', 'Производство работ',
  ]));
  expect(groups.find(group => group.id === 'materials').tabs).toEqual([
    'Материалы', 'Входной контроль', 'Кабельная продукция',
  ]);
  expect(groups.find(group => group.id === 'docs').tabs).toEqual(expect.arrayContaining([
    'АОСР', 'Журнал ТБ', 'Предписания', '📁 Реестр', '✉️ Переписка', 'КС-2', 'КС-3',
    'Акты технадзора', 'Замечания ГСН', 'Гарантия',
  ]));
  expect(groups.find(group => group.id === 'finance').tabs).toEqual(['Финансы']);
});

test('all existing tab IDs open their correct group, even with a stale group from a link', () => {
  const select = jest.fn();
  const setGroup = jest.fn();
  const view = tab => <ProjectTabsNav C={{}} role="директор" activeProjectTab={tab}
    activeTabGroup="journals" setActiveProjectTab={select} setActiveTabGroup={setGroup} />;
  const { rerender } = render(view('Общее'));
  for (const group of projectTabGroupsForRole('директор')) {
    for (const tab of [...group.tabs, ...(group.hiddenTabs || [])]) {
      rerender(view(tab));
      const groups = within(screen.getByRole('group', { name: 'Разделы объекта' }));
      expect(groups.getByRole('button', { name: group.label, pressed: true })).toBeInTheDocument();
      const row = within(screen.getByRole('group', { name: 'Вкладки: ' + group.label }));
      const current = row.getByRole('button', { name: tab === 'Финансы' ? 'Сводка' : tab, pressed: true });
      expect(current.style.minHeight).toBe('44px');
      expect(row.getAllByRole('button')).toHaveLength(group.tabs.length + (group.tabs.includes(tab) ? 0 : 1));
    }
  }
  expect(select).not.toHaveBeenCalled();
  expect(setGroup).not.toHaveBeenCalled();
});

test('a group opens the existing first tab and reselecting it preserves the current form', () => {
  const select = jest.fn();
  const setGroup = jest.fn();
  const Cabinet = () => {
    const [tab, setTab] = React.useState('Общее');
    return <ProjectTabsNav C={{}} role="директор" activeProjectTab={tab}
      setActiveTabGroup={setGroup} setActiveProjectTab={next => { select(next); setTab(next); }} />;
  };
  render(<Cabinet />);
  const groups = within(screen.getByRole('group', { name: 'Разделы объекта' }));
  for (const group of projectTabGroupsForRole('директор').slice(1)) {
    fireEvent.click(groups.getByRole('button', { name: group.label }));
    expect(setGroup).toHaveBeenLastCalledWith(group.id);
    expect(select).toHaveBeenLastCalledWith(group.tabs[0]);
    const row = within(screen.getByRole('group', { name: 'Вкладки: ' + group.label }));
    const tab = group.tabs[group.tabs.length - 1];
    fireEvent.click(row.getByRole('button', { name: tab === 'Финансы' ? 'Сводка' : tab }));
    expect(select).toHaveBeenLastCalledWith(tab);
    const calls = select.mock.calls.length;
    fireEvent.click(groups.getByRole('button', { name: group.label, pressed: true }));
    expect(select).toHaveBeenCalledTimes(calls);
  }
});

test('keeps a newly selected journal tab inside the scroller on a narrow screen', () => {
  const nav = tab => <ProjectTabsNav C={{}} role="директор" activeProjectTab={tab} />;
  const { container, rerender, getByRole } = render(nav('Журнал ТБ'));
  const row = container.querySelector('.project-nav-tabs');
  row.getBoundingClientRect = () => ({ left: 30, right: 290 });
  getByRole('button',{name:'Предписания'}).getBoundingClientRect = () => ({ left: 210, right: 330 });
  rerender(nav('Предписания'));
  expect(row.scrollLeft).toEqual(110);
});

test.each(['главный_инженер', 'прораб'])('site role %s has four groups and no finance entry', role => {
  render(<ProjectTabsNav C={{}} role={role} activeProjectTab="Производство работ" />);
  const groups = within(screen.getByRole('group', { name: 'Разделы объекта' }));
  expect(groups.getAllByRole('button')).toHaveLength(4);
  expect(groups.queryByRole('button', { name: 'Деньги' })).not.toBeInTheDocument();
  const row = within(screen.getByRole('group', { name: 'Вкладки: Работы' }));
  expect(row.getByRole('button', { name: 'Погода' })).toBeInTheDocument();
  if (role === 'главный_инженер') expect(row.queryByRole('button', { name: 'Расчёт с бригадой' })).not.toBeInTheDocument();
});

test('feature flag off keeps the original schedule and stages visible instead of the director map', () => {
  const flag = process.env.REACT_APP_FEATURE_DIRECTOR_MAP;
  process.env.REACT_APP_FEATURE_DIRECTOR_MAP = 'false';
  try {
    jest.isolateModules(() => {
      const getGroups = require('./ProjectTabsNav').projectTabGroupsForRole;
      const group = getGroups('директор').find(item => item.id === 'object');
      expect(group.tabs).toEqual(expect.arrayContaining(['График', 'Этапы']));
      expect(group.tabs).not.toContain('Карта руководителя');
      expect(group.hiddenTabs).toEqual([]);
    });
  } finally {
    if (flag === undefined) delete process.env.REACT_APP_FEATURE_DIRECTOR_MAP;
    else process.env.REACT_APP_FEATURE_DIRECTOR_MAP = flag;
  }
});

test.each(['директор', 'прораб', 'главный_инженер'])('legacy journal entry resolves to the first work tab for %s', role => {
  const select = jest.fn();
  const changeGroup = jest.fn();
  const { rerender } = render(<ProjectTabsNav C={{}} role={role} activeProjectTab="Общее"
    setActiveProjectTab={select} setActiveTabGroup={changeGroup}/>);
  fireEvent.click(screen.getByRole('button', {name:'Работы'}));
  expect(select).toHaveBeenLastCalledWith('Производство работ');
  rerender(<ProjectTabsNav C={{}} role={role} activeProjectTab="Главный"
    setActiveProjectTab={select} setActiveTabGroup={changeGroup}/>);
  expect(screen.getByRole('button', {name:'Работы', pressed:true})).toBeInTheDocument();
  expect(screen.getByRole('button', {name:'Производство работ', pressed:true})).toBeInTheDocument();
  expect(screen.queryByRole('button', {name:'Главный'})).not.toBeInTheDocument();
  expect(select).toHaveBeenCalledTimes(1);
});

test.each(['директор', 'бухгалтер', 'сметчик', 'главный_инженер', 'прораб'])('legacy passport tab opens overview for %s without another tab', role => {
  const select = jest.fn();
  render(<ProjectTabsNav C={{}} role={role} activeProjectTab="Паспорт"
    setActiveProjectTab={select} setActiveTabGroup={jest.fn()}/>);
  expect(screen.getByRole('button', {name:'Обзор', pressed:true})).toBeInTheDocument();
  expect(screen.getByRole('button', {name:'Общее', pressed:true})).toBeInTheDocument();
  expect(screen.queryByRole('button', {name:'Паспорт'})).not.toBeInTheDocument();
  expect(select).not.toHaveBeenCalled();
});

test('director can jump to another group in one selection, keeping actual tab IDs', () => {
  const setTab = jest.fn();
  const setGroup = jest.fn();
  const view = tab => <ProjectTabsNav C={{}} role="директор" activeProjectTab={tab}
    setActiveProjectTab={setTab} setActiveTabGroup={setGroup}/>;
  const {rerender} = render(view('Паспорт'));
  const picker = screen.getByRole('combobox', {name:'Перейти к вкладке объекта'});
  expect(picker).toHaveValue('Общее');
  expect(within(picker).getAllByRole('option').map(item=>item.value))
    .toEqual(projectTabGroupsForRole('директор').flatMap(group=>group.tabs));
  fireEvent.change(picker, {target:{value:'КС-3'}});
  expect(setGroup).toHaveBeenCalledWith('docs');
  expect(setTab).toHaveBeenCalledWith('КС-3');
  rerender(view('КС-3'));
  expect(picker).toHaveValue('КС-3');
  fireEvent.change(picker, {target:{value:'КС-3'}});
  expect(setTab).toHaveBeenCalledTimes(1);
  fireEvent.change(picker, {target:{value:'Финансы'}});
  expect(setGroup).toHaveBeenLastCalledWith('finance');
  expect(setTab).toHaveBeenLastCalledWith('Финансы');
});

test('direct-link tabs are shown only while active, without adding destinations for other roles', () => {
  const setTab = jest.fn();
  const view = (tab,role='директор') => <ProjectTabsNav C={{}} role={role} activeProjectTab={tab}
    setActiveProjectTab={setTab} setActiveTabGroup={jest.fn()}/>;
  const {rerender} = render(view('Погода'));
  expect(screen.getByRole('option',{name:'Погода'})).toBeDisabled();
  rerender(view('Главный'));
  expect(screen.getByRole('combobox')).toHaveValue('Производство работ');
  expect(screen.queryByRole('option',{name:'Погода'})).toBeNull();
  rerender(view('Неизвестная вкладка'));
  expect(screen.getByRole('combobox')).toHaveValue('');
  expect(setTab).not.toHaveBeenCalled();
  rerender(view('Погода','прораб'));
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.getByRole('button',{name:'Погода',pressed:true})).toBeVisible();
});
