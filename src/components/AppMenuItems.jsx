import React from 'react';
import {
  BarChart3,
  Calculator,
  CloudSun,
  ClipboardList,
  CreditCard,
  DollarSign,
  FolderKanban,
  Globe2,
  Handshake,
  LayoutDashboard,
  Package,
  ScrollText,
  Settings,
  Shield,
  ShoppingCart,
  UserCheck,
} from 'lucide-react';

export const MENU_GROUPS = [
  { id: 'work', label: 'Работа', pages: ['dashboard', 'projects', 'estimates', 'assignments', 'weather'] },
  { id: 'supply', label: 'Снабжение и склад', pages: ['supply', 'warehouse'] },
  { id: 'money', label: 'Деньги', pages: ['accounting', 'myexpenses'] },
  { id: 'people', label: 'Люди', pages: ['personnel', 'users'] },
  { id: 'sales', label: 'Продажи', pages: ['crm', 'site'] },
  { id: 'other', label: 'Прочее', pages: ['analytics', 'activitylog', 'settings'] },
];

// Presentation only: the underlying route IDs remain separate for permissions,
// notifications and navigation to existing records.
export const PEOPLE_PAGES = [
  { id: 'personnel', label: 'Сотрудники' },
  { id: 'users', label: 'Доступ' },
];

export const peopleMenuTabs = (items = []) => {
  const allowed = new Set((Array.isArray(items) ? items : []).filter(Boolean).map(item => item.id));
  return PEOPLE_PAGES.filter(page => allowed.has(page.id));
};

export const isMenuItemActive = (item, activePage) =>
  (item.pageIds || [item.id]).includes(activePage);

export const menuPageLabel = (items, activePage) => {
  const item = (Array.isArray(items) ? items : []).find(row => row?.id === activePage);
  if (!item) return undefined;
  return PEOPLE_PAGES.some(page => page.id === activePage) ? 'Люди' : item.label;
};

export const groupMenuItems = (items = []) => {
  const rows = Array.isArray(items) ? items.filter(Boolean) : [];
  const byId = new Map(rows.map(item => [item.id, item]));
  const used = new Set();
  const groups = MENU_GROUPS.map(group => {
    const groupItems = group.pages.map(id => byId.get(id)).filter(Boolean);
    groupItems.forEach(item => used.add(item.id));
    if (group.id === 'people' && groupItems.length) {
      return { id: group.id, label: group.label, standalone: true, items: [{
        ...groupItems[0], label: 'Люди', pageIds: groupItems.map(item => item.id),
      }] };
    }
    return { id: group.id, label: group.label, items: groupItems };
  }).filter(group => group.items.length);
  const rest = rows.filter(item => item.id !== 'companychat' && !used.has(item.id));
  if (rest.length) groups.push({ id: 'more', label: 'Ещё', items: rest });
  return groups;
};

export const buildAppMenuItems = () => [
  { id: 'dashboard', icon: <LayoutDashboard size={18} />, label: 'Главная' },
  { id: 'analytics', icon: <BarChart3 size={18} />, label: 'Аналитика' },
  { id: 'crm', icon: <Handshake size={18} />, label: 'CRM' },
  { id: 'projects', icon: <FolderKanban size={18} />, label: 'Объекты' },
  { id: 'assignments', icon: <ClipboardList size={18} />, label: 'Поручения' },
  { id: 'site', icon: <Globe2 size={18} />, label: 'Сайт' },

  { id: 'warehouse', icon: <Package size={18} />, label: 'Склад' },
  { id: 'supply', icon: <ShoppingCart size={18} />, label: 'Снабжение' },
  { id: 'accounting', icon: <DollarSign size={18} />, label: 'Бухгалтерия' },
  { id: 'personnel', icon: <UserCheck size={18} />, label: 'Персонал' },
  { id: 'users', icon: <Shield size={18} />, label: 'Пользователи' },

  { id: 'estimates', icon: <Calculator size={18} />, label: 'Сметы' },
  { id: 'weather', icon: <CloudSun size={18} />, label: 'Погода / ЖПР' },

  { id: 'myexpenses', icon: <CreditCard size={18} />, label: 'Мои траты' },
  { id: 'activitylog', icon: <ScrollText size={18} />, label: 'Журнал' },
  { id: 'settings', icon: <Settings size={18} />, label: 'Настройки' },
];
