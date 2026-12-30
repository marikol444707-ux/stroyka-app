const MAIN = 'Основной склад';

export const DESTINATION_ROLES = ['директор', 'зам_директора', 'главный_инженер', 'снабженец'];

export const defaultDestination = project => project === MAIN ? 'main' : 'object';

export const destinationLabel = (project, target) =>
  (target || defaultDestination(project)) === 'main'
    ? MAIN
    : project ? 'Склад объекта «' + project + '»' : 'Склад объекта';

export const invoiceProcurementProject = (invoice = {}) => {
  const project = String(invoice.project || '').trim();
  if (project) return project;
  const location = String(invoice.location || '').trim();
  return location && location !== MAIN ? location : '';
};

export const invoicePhysicalLocation = (invoice = {}) => {
  const target = String(invoice.warehouseTarget || invoice.warehouse_target || '').trim();
  const location = String(invoice.location || '').trim();
  if (target === 'main' || location === MAIN) return MAIN;
  return location || String(invoice.project || '').trim();
};

export function deliveryWarehouse(project, target) {
  const name = typeof project === 'string' ? project.trim() : '';
  if (!name) return { target: null, label: 'Не определён', location: '', main: false };
  const effective = target ?? defaultDestination(name);
  if (!['main', 'object'].includes(effective) || (name === MAIN && effective !== 'main')) {
    return { target: null, label: 'Требует сверки', location: '', main: false, invalid: true };
  }
  return {
    target: effective,
    label: destinationLabel(name, effective),
    location: effective === 'main' ? MAIN : name,
    main: effective === 'main',
  };
}
