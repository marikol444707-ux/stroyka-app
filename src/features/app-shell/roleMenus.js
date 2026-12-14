import { buildAppMenuItems } from '../../components/AppMenuItems';
import { ROLES } from '../../constants/roles';

export const CONSTRUCTION_CONTROL_MENU = [
  { id: 'works', label: 'Работы и акты' },
  { id: 'photos', label: 'Фото' },
  { id: 'remarks', label: 'Предписания' },
  { id: 'documents', label: 'Документы' },
];

export function menuForRole(role) {
  if (role === 'стройконтроль') return CONSTRUCTION_CONTROL_MENU;
  const items = buildAppMenuItems()
    .filter((item) => (ROLES[role] || []).includes(item.id))
    .map(({ id, label }) => ({ id, label }));
  if (items.length) return items;
  if (role === 'заказчик') {
    return [
      { id: 'object', label: 'Объект' },
      { id: 'documents', label: 'Документы' },
    ];
  }
  if (role === 'технадзор') {
    return [
      { id: 'works', label: 'Работы' },
      { id: 'remarks', label: 'Предписания' },
      { id: 'acts', label: 'Акты' },
    ];
  }
  return [{ id: 'cabinet', label: 'Кабинет' }];
}
