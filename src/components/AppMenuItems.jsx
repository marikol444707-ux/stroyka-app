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
  { id: 'other', label: 'Прочее', pages: ['analytics', 'activitylog'] },
  { id: 'company', label: 'Компания', pages: ['settings'] },
];

// Presentation only: the underlying route IDs remain separate for permissions,
// notifications and navigation to existing records.
export const PEOPLE_PAGES = [
  { id: 'personnel', label: 'Сотрудники' },
  { id: 'users', label: 'Доступ' },
];

export const CONTROL_PAGES = [
  { id: 'analytics', label: 'Сводка' },
  { id: 'accounting', label: 'Деньги и долги' },
  { id: 'activitylog', label: 'Журнал действий' },
];

export const controlNavigationRole = (user, companyContext) => {
  const company = companyContext?.selectedCompany ||
    (companyContext?.companies?.length === 1 ? companyContext.companies[0] : null);
  return company?.role || user?.role || '';
};

// A shortcut to an existing accounting tab, not a new permitted page.
export const showSupplierContractsShortcut = (items, role, context) => {
  const company = context?.selectedCompany;
  const id = Number(context?.selectedCompanyId);
  return role === 'директор' && context?.mode === 'company' && Boolean(context.context)
    && !context.loading && !context.error && company?.role === role
    && Number.isSafeInteger(id) && id > 0 && Number(company.companyId) === id
    && !company.readOnly && company.active !== false && company.companyActive !== false
    && Array.isArray(items) && items.some(item => item?.id === 'accounting');
};

const isControlRole = role => ['директор', 'зам_директора'].includes(role);
const hasControlPage = id => CONTROL_PAGES.some(page => page.id === id);

export const controlMenuTabs = (items = [], role) => {
  if (!isControlRole(role)) return [];
  const allowed = new Set((Array.isArray(items) ? items : []).filter(Boolean).map(item => item.id));
  return CONTROL_PAGES.filter(page => allowed.has(page.id));
};

export const peopleMenuTabs = (items = []) => {
  const allowed = new Set((Array.isArray(items) ? items : []).filter(Boolean).map(item => item.id));
  return PEOPLE_PAGES.filter(page => allowed.has(page.id));
};

export const isMenuItemActive = (item, activePage) =>
  (item.pageIds || [item.id]).includes(activePage);

export const menuPageLabel = (items, activePage, role) => {
  const item = (Array.isArray(items) ? items : []).find(row => row?.id === activePage);
  if (!item) return undefined;
  if (isControlRole(role) && hasControlPage(activePage)) return 'Контроль';
  return PEOPLE_PAGES.some(page => page.id === activePage) ? 'Люди' : item.label;
};

export const groupMenuItems = (items = [], role) => {
  const original = Array.isArray(items) ? items.filter(Boolean) : [];
  const objectEstimates = ['директор','зам_директора','главный_инженер','прораб'].includes(role)
    && original.some(item=>item.id==='projects') && original.some(item=>item.id==='estimates');
  // Navigation composition only: keep the real estimates destination for old
  // links and the editor, and keep the full menu for the estimate specialist.
  const objectWeather = ['главный_инженер','прораб'].includes(role)
    && original.some(item=>item.id==='projects') && original.some(item=>item.id==='weather');
  const covered = ['projects',...(objectEstimates?['estimates']:[]),...(objectWeather?['weather']:[])];
  const rows = original.filter(item=>item.id==='projects'||!covered.includes(item.id))
    .map(item=>item.id==='projects'&&covered.length>1 ? {...item,pageIds:covered} : item);
  const byId = new Map(rows.map(item => [item.id, item]));
  const used = new Set();
  const control = isControlRole(role);
  const config = control ? MENU_GROUPS.flatMap(group => {
    const rest = { ...group, pages: group.pages.filter(id => !hasControlPage(id)) };
    return group.id === 'money' ? [
      { id: 'control', label: 'Контроль', pages: CONTROL_PAGES.map(page => page.id) }, rest,
    ] : [rest];
  }) : MENU_GROUPS;
  const groups = config.map(group => {
    const groupItems = group.pages.map(id => byId.get(id)).filter(Boolean);
    groupItems.forEach(item => used.add(item.id));
    if (['people','control'].includes(group.id) && groupItems.length) {
      return { id: group.id, label: group.label, standalone: true, items: [{
        ...groupItems[0], label: group.label, pageIds: groupItems.map(item => item.id),
      }] };
    }
    if (group.id === 'company' && groupItems.length) {
      return { id: group.id, label: group.label, standalone: true, items: groupItems };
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
  { id: 'weather', icon: <CloudSun size={18} />, label: 'Погода' },

  { id: 'myexpenses', icon: <CreditCard size={18} />, label: 'Мои траты' },
  { id: 'activitylog', icon: <ScrollText size={18} />, label: 'Журнал' },
  { id: 'settings', icon: <Settings size={18} />, label: 'Настройки компании' },
];
