import { readFileSync } from 'fs';
import path from 'path';
import { fireEvent, render, screen } from '@testing-library/react';
import { buildAppMenuItems, groupMenuItems, isMenuItemActive, peopleMenuTabs, menuPageLabel, controlMenuTabs, controlNavigationRole } from './AppMenuItems';
import MobileMenuSheet from './MobileMenuSheet';
import { ROLES } from '../constants/roles';

test('company user management is reachable for leadership only',()=>{
  expect(buildAppMenuItems().find(item=>item.id==='users').label).toBe('Пользователи');
  const allowed=Object.entries(ROLES).filter(([,pages])=>pages.includes('users')).map(([role])=>role).sort();
  expect(allowed).toEqual(['директор','зам_директора']);
});

test('director items stay inside the short menu groups and do not add pages', () => {
  const allowed = new Set(ROLES.директор);
  const items = buildAppMenuItems().filter(item => allowed.has(item.id));
  const groups = groupMenuItems(items, 'директор');
  expect(groups.map(group => group.label)).toEqual([
    'Работа', 'Снабжение и склад', 'Контроль', 'Деньги', 'Люди', 'Продажи', 'Компания',
  ]);
  expect(groups.find(group => group.label === 'Работа').items.map(item => item.label)).toEqual([
    'Главная', 'Объекты', 'Поручения',
  ]);
  const control = groups.find(group => group.id === 'control');
  expect(control).toMatchObject({standalone:true, items:[{id:'analytics', label:'Контроль', pageIds:['analytics','accounting','activitylog']}]});
  expect(isMenuItemActive(control.items[0], 'activitylog')).toBe(true);
  expect(groups.find(group => group.id === 'money').items.map(item=>item.id)).toEqual(['myexpenses']);
  const people = groups.find(group => group.label === 'Люди').items;
  expect(people).toHaveLength(1);
  expect(people[0]).toMatchObject({id:'personnel',label:'Люди',pageIds:['personnel','users']});
  expect(isMenuItemActive(people[0], 'users')).toBe(true);
  expect(groups.flatMap(group => group.items.flatMap(item => item.pageIds || [item.id])).sort()).toEqual(items.map(item => item.id).sort());
  expect(groups.find(group => group.label === 'Продажи').items.map(item => item.id)).toEqual(['crm', 'site']);
  expect(items.map(item => item.id)).not.toContain('weather');
  expect(items.map(item => item.id).sort()).toEqual(
    buildAppMenuItems().map(item => item.id).filter(id => allowed.has(id)).sort(),
  );
});

test('the mobile menu sheet uses the same groups', () => {
  const items = buildAppMenuItems().filter(item => ROLES.директор.includes(item.id));
  render(<MobileMenuSheet showMobileMenu role="директор" menuItems={items} activePage="dashboard" C={{ textSec: '#333', bgWhite: '#fff', border: '#ddd', borderDark: '#ccc' }} />);
  expect(screen.getByRole('button', {name:'Контроль'})).toBeInTheDocument();
  expect(screen.getByText('Снабжение и склад')).toBeInTheDocument();
  expect(screen.getByText('Люди')).toBeInTheDocument();
  expect(screen.getByText('Продажи')).toBeInTheDocument();
  expect(screen.getByRole('button', {name:'Люди'})).toBeInTheDocument();
  expect(screen.queryByRole('button', {name:'Пользователи'})).not.toBeInTheDocument();
});

test('the legacy users route highlights the single people entry on mobile', () => {
  const items = buildAppMenuItems().filter(item => ['personnel','users'].includes(item.id));
  const navigateTo = jest.fn();
  const close = jest.fn();
  render(<MobileMenuSheet showMobileMenu menuItems={items} activePage="users" navigateTo={navigateTo} setShowMobileMenu={close}/>);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  const people = screen.getByRole('button', {name:'Люди'});
  expect(people).toHaveAttribute('aria-current','page');
  expect(people).toHaveStyle({gridColumn:'1 / -1'});
  fireEvent.click(people);
  expect(navigateTo).toHaveBeenCalledWith('personnel');
  expect(close).toHaveBeenCalledWith(false);
});

test('people navigation retains only pages present in the filtered role menu', () => {
  const original = buildAppMenuItems();
  const personnel = original.filter(item => item.id === 'personnel');
  expect(peopleMenuTabs(personnel)).toEqual([{id:'personnel',label:'Сотрудники'}]);
  expect(groupMenuItems(personnel)[0].items[0].pageIds).toEqual(['personnel']);
  expect(peopleMenuTabs([])).toEqual([]);
  // Preserve the existing users destination even if it is the only permitted page.
  const users = original.filter(item => item.id === 'users');
  expect(groupMenuItems(users)[0].items[0]).toMatchObject({id:'users',label:'Люди',pageIds:['users']});
  expect(menuPageLabel(original,'users')).toBe('Люди');
  expect(menuPageLabel(original,'personnel')).toBe('Люди');
});


test('Control preserves only permitted destinations and the accountant keeps accounting', () => {
  const original = buildAppMenuItems();
  const subset = original.filter(item => ['accounting','activitylog'].includes(item.id));
  expect(controlMenuTabs(subset, 'зам_директора').map(tab=>tab.id)).toEqual(['accounting','activitylog']);
  expect(groupMenuItems(subset, 'директор')[0].items[0]).toMatchObject({
    id:'accounting',label:'Контроль',pageIds:['accounting','activitylog'],
  });
  expect(controlMenuTabs([], 'директор')).toEqual([]);
  expect(controlMenuTabs(original,'бухгалтер')).toEqual([]);
  const accountant = original.filter(item => ROLES.бухгалтер.includes(item.id));
  expect(groupMenuItems(accountant,'бухгалтер').flatMap(group=>group.items).find(item=>item.id==='accounting').label).toBe('Бухгалтерия');
  expect(menuPageLabel(original,'accounting','бухгалтер')).toBe('Бухгалтерия');
  expect(menuPageLabel(original,'accounting','директор')).toBe('Контроль');
  expect(controlNavigationRole({role:'директор'}, {selectedCompany:{role:'бухгалтер'}})).toBe('бухгалтер');
  expect(controlNavigationRole({role:'бухгалтер'}, {companies:[{role:'зам_директора'}]})).toBe('зам_директора');
});

test('mobile Control highlights the legacy journal page and opens the permitted overview', () => {
  const items = buildAppMenuItems().filter(item => ['analytics','accounting','activitylog'].includes(item.id));
  const navigateTo = jest.fn();
  const close = jest.fn();
  render(<MobileMenuSheet showMobileMenu role="зам_директора" menuItems={items} activePage="activitylog" navigateTo={navigateTo} setShowMobileMenu={close}/>);
  const control = screen.getByRole('button', {name:'Контроль'});
  expect(control).toHaveAttribute('aria-current','page');
  expect(screen.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(control);
  expect(navigateTo).toHaveBeenCalledWith('analytics');
  expect(close).toHaveBeenCalledWith(false);
});


test.each(['директор','зам_директора','главный_инженер','прораб'])('one Objects entry covers estimates for %s',role=>{
  const rows = buildAppMenuItems().filter(row=>ROLES[role].includes(row.id));
  const menu = groupMenuItems(rows,role).flatMap(group=>group.items);
  expect(menu.find(row=>row.id==='projects').pageIds).toEqual(['projects','estimates',...(ROLES[role].includes('weather')?['weather']:[])]);
  expect(isMenuItemActive(menu.find(row=>row.id==='projects'),'estimates')).toBe(true);
  expect(menu.find(row=>row.id==='estimates')).toBeUndefined();
  expect(groupMenuItems(rows.filter(row=>row.id==='estimates'),role)[0].items[0].id).toBe('estimates');
});

test('estimator keeps a separate global register',()=>{
  const rows=buildAppMenuItems().filter(row=>ROLES.сметчик.includes(row.id));
  const menu=groupMenuItems(rows,'сметчик').flatMap(group=>group.items);
  expect(menu.find(row=>row.id==='estimates').label).toBe('Сметы');
  expect(menu.find(row=>row.id==='projects').pageIds).toBeUndefined();
});


test('company settings have one standalone menu entry and the old settings destination remains intact',()=>{
  const original=buildAppMenuItems(), rows=original.filter(row=>ROLES.директор.includes(row.id));
  const company=groupMenuItems(rows,'директор').find(group=>group.id==='company');
  expect(company).toMatchObject({label:'Компания',standalone:true,items:[{id:'settings',label:'Настройки компании'}]});
  expect(menuPageLabel(original,'settings','директор')).toBe('Настройки компании');
  expect(groupMenuItems(rows.filter(row=>row.id!=='settings'),'директор').find(group=>group.id==='company')).toBeUndefined();
  const navigateTo=jest.fn(), close=jest.fn();
  render(<MobileMenuSheet showMobileMenu role="директор" menuItems={rows} activePage="settings" navigateTo={navigateTo} setShowMobileMenu={close}/>);
  const settings=screen.getByRole('button',{name:'Настройки компании'});
  expect(settings).toHaveAttribute('aria-current','page');
  expect(settings).toHaveStyle({gridColumn:'1 / -1'});
  fireEvent.click(settings);
  expect(navigateTo).toHaveBeenCalledWith('settings');
  expect(close).toHaveBeenCalledWith(false);
});


test.each(['главный_инженер','прораб'])('weather is covered by Objects while its existing destination is retained for %s',role=>{
  const rows=buildAppMenuItems().filter(row=>ROLES[role].includes(row.id));
  expect(rows.find(row=>row.id==='weather')).toBeDefined();
  const grouped=groupMenuItems(rows,role).flatMap(group=>group.items);
  expect(grouped.find(row=>row.id==='weather')).toBeUndefined();
  expect(isMenuItemActive(grouped.find(row=>row.id==='projects'),'weather')).toBe(true);
  expect(groupMenuItems(rows.filter(row=>row.id==='weather'),role)[0].items[0].id).toBe('weather');
});

test('меню «Ещё» сохраняет выделение «Контроля» и читаемые кнопки при смене темы', () => {
  const root = document.documentElement;
  const old = root.getAttribute('data-theme');
  const style = document.createElement('style');
  style.textContent = readFileSync(path.join(__dirname, 'MobileMenuSheet.css'), 'utf8');
  document.head.appendChild(style);
  try {
    const menuItems = buildAppMenuItems().filter(item => ROLES.директор.includes(item.id));
    const companyContext = {mode:'company', context:'demo', selectedCompanyId:2, selectedCompany:{companyId:2,role:'директор'}};
    const navigateTo = jest.fn();
    render(<MobileMenuSheet showMobileMenu menuItems={menuItems} activePage="accounting"
      role="директор" companyContext={companyContext} navigateTo={navigateTo}/>);
    const control = screen.getByRole('button', {name:'Контроль', current:'page'});
    const contracts = screen.getByRole('button', {name:'Договоры поставщиков'});
    const warehouse = screen.getByRole('button', {name:'Склад'});
    for (const [theme, text, active] of [
      ['light', 'rgb(25, 62, 53)', 'rgb(0, 107, 81)'],
      ['dark', 'rgb(228, 247, 239)', 'rgb(117, 227, 189)'],
    ]) {
      root.dataset.theme = theme;
      expect(getComputedStyle(control).backgroundColor).toBe(active);
      expect(getComputedStyle(warehouse).color).toBe(text);
      expect(getComputedStyle(contracts).color).toBe(text);
    }
    fireEvent.click(warehouse);
    expect(navigateTo).toHaveBeenCalledWith('warehouse');
  } finally {
    style.remove();
    if (old === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', old);
  }
});
