import { render, screen } from '@testing-library/react';
import { buildAppMenuItems, groupMenuItems } from './AppMenuItems';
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
  const groups = groupMenuItems(items);
  expect(groups.map(group => group.label)).toEqual([
    'Работа', 'Снабжение и склад', 'Деньги', 'Люди', 'Продажи', 'Прочее',
  ]);
  expect(groups.find(group => group.label === 'Работа').items.map(item => item.label)).toEqual([
    'Главная', 'Объекты', 'Сметы', 'Поручения',
  ]);
  expect(groups.find(group => group.label === 'Люди').items.map(item => item.id)).toEqual(['personnel', 'users']);
  expect(groups.find(group => group.label === 'Продажи').items.map(item => item.id)).toEqual(['crm', 'site']);
  expect(items.map(item => item.id)).not.toContain('weather');
  expect(items.map(item => item.id).sort()).toEqual(
    buildAppMenuItems().map(item => item.id).filter(id => allowed.has(id)).sort(),
  );
});

test('the mobile menu sheet uses the same groups', () => {
  const items = buildAppMenuItems().filter(item => ROLES.директор.includes(item.id));
  render(<MobileMenuSheet showMobileMenu menuItems={items} activePage="dashboard" C={{ textSec: '#333', bgWhite: '#fff', border: '#ddd', borderDark: '#ccc' }} />);
  expect(screen.getByText('Снабжение и склад')).toBeInTheDocument();
  expect(screen.getByText('Люди')).toBeInTheDocument();
  expect(screen.getByText('Продажи')).toBeInTheDocument();
  expect(screen.getByText('Пользователи')).toBeInTheDocument();
});
