// Tasks follow the latest server-authorized request rows, not browser history.
export function supplyTaskNotifications(requests, user, companyContext, data = {}) {
  const companyId = Number(companyContext?.selectedCompanyId);
  if (!(companyId > 0) || companyContext?.loading || companyContext?.mode !== 'company' || !user?.id) return [];
  const company = companyContext.selectedCompany;
  if (Number(company?.companyId) !== companyId || company?.readOnly || company?.active === false || company?.companyActive === false) return [];
  const role = company.role;
  if (user.supportDataSession || !Number.isSafeInteger(Number(user.id)) || Number(user.id) <= 0) return [];
  const leadership = ['директор', 'зам_директора'].includes(role);
  const assigned = new Set([...(company.assignedProjects || []), company.projectName].filter(Boolean));
  const owned = row => Number(row.companyId) === companyId && Number.isSafeInteger(Number(row.id)) && Number(row.id) > 0;
  const rows = (requests || []).filter(owned);
  const notes = [];
  if (role === 'прораб') {
    for (const row of rows) {
      if (row.status !== 'Новая' || row.outsideEstimate || row.prorabConfirmedAt || !assigned.has(row.project)
          || !['мастер','бригадир','субподрядчик'].includes(row.requestedByRole)
          || !(Number(row.requestedById) > 0) || Number(row.requestedById) === Number(user.id)) continue;
      notes.push({
        id: ['supply-confirm', companyId, row.id, row.createdAt].join(':'),
        type: 'supply', recipientUserId: user.id, supplyRequestId: Number(row.id), supplyTaskTab: 'inbox',
        text: 'Заявка №' + row.id + ' · ' + row.project + ' — проверить и утвердить', read: false,
      });
    }
  }
  if (['прораб','кладовщик'].includes(role)) {
    for (const row of (data.deliveries || []).filter(owned)) {
      if (row.status !== 'В пути' || row.receivedAt || !assigned.has(row.project)) continue;
      notes.push({
        id: ['delivery', companyId, row.id, row.status].join(':'),
        type: 'delivery', recipientUserId: user.id, supplyDeliveryId: row.id, supplyTaskTab: 'deliveries',
        text: 'Поставка №' + row.id + ' · ' + row.project + ' — в пути', read: false,
      });
    }
  }
  if (leadership || ['снабженец','прораб','кладовщик'].includes(role)) {
    for (const row of (data.claims || []).filter(owned)) {
      if (!['Открыта','В работе'].includes(row.status) || !(Number(row.deliveryId) > 0)
          || (!leadership && !assigned.has(row.project))) continue;
      notes.push({
        id: ['supply-claim', companyId, row.id, row.version, row.status].join(':'),
        type: 'delivery', recipientUserId: user.id, supplyDeliveryId: row.deliveryId, supplyTaskTab: 'deliveries',
        text: 'Претензия №' + row.id + ' · ' + row.project + ' · ' + row.status, read: false,
      });
    }
  }
  if (role === 'бухгалтер') {
    for (const row of (data.invoices || []).filter(owned)) {
      if (!['На утверждении','Утверждён','Частично оплачен'].includes(row.status)) continue;
      notes.push({
        id: ['supplier-invoice', companyId, row.id, row.status, row.paidAt].join(':'),
        type: 'supplyinv', recipientUserId: user.id, supplyInvoiceId: row.id, supplyTaskTab: 'invoices',
        invoiceProject: row.projectName || 'Без объекта', invoiceNumber: row.invoiceNumber || '',
        text: 'Счёт №' + (row.invoiceNumber || row.id) + ' · ' + row.supplierName + ' · ' + row.status, read: false,
      });
    }
    return notes;
  }
  if (leadership || role === 'снабженец') {
    const offers = (data.offers || []).filter(owned);
    const chosen = new Set(offers.filter(o => o.status === 'Утверждено').map(o => Number(o.requestId)));
    const pending = new Map(rows.filter(r => r.status === 'КП запрошены' && (leadership || assigned.has(r.project)))
      .map(r => [Number(r.id),r]));
    for (const offer of offers) {
      const row = pending.get(Number(offer.requestId));
      if (!row || offer.status !== 'Получено' || chosen.has(Number(row.id))) continue;
      notes.push({
        id: ['supply-offer', companyId, offer.id, offer.respondedAt].join(':'),
        type: 'supply', recipientUserId: user.id, supplyRequestId: Number(row.id), supplyTaskTab: 'all',
        text: 'Получено КП №' + offer.id + ' по заявке №' + row.id + ' · ' + row.project, read: false,
      });
    }
  }
  if (['прораб', 'мастер', 'бригадир', 'субподрядчик'].includes(role)) {
    // Only server-authorized rows with an exact author. A matching name is not ownership.
    return notes.concat(rows.filter(row => String(row.requestedById) === String(user.id)
      && (['Утверждена', 'КП запрошены', 'Отклонена'].includes(row.status)
        || (role !== 'прораб' && row.status === 'В пути')))
      .map(row => ({
        id: ['supply-decision', companyId, user.id, row.id, row.status].join(':'),
        type: 'supply',
        supplyDecision: true,
        recipientUserId: user.id,
        supplyRequestId: Number(row.id),
        supplyTaskTab: role === 'прораб' ? 'all' : 'mine',
        text: 'Ваша заявка №' + row.id + (row.project ? ' · ' + row.project : '') + ' · ' + row.status,
        time: '',
        read: false,
      })));
  }
  if (!leadership && role !== 'снабженец') return notes;
  const status = leadership ? 'Подтверждена прорабом' : 'Утверждена';
  const outside = row => role === 'директор' && row.status === 'Новая' && row.outsideEstimate;
  return notes.concat(rows.filter(row => (outside(row) || (row.status === status && (leadership || assigned.has(row.project))
    && row.prorabConfirmedAt && (leadership ? !row.directorApprovedAt : Boolean(row.directorApprovedAt)
      && (!Array.isArray(row.selectedSuppliers) || !row.selectedSuppliers.length)))))
    .map(row => ({
      id: ['supply-task', companyId, row.id, role, row.status, row.prorabConfirmedAt, row.directorApprovedAt].join(':'),
      type: 'supply',
      recipientUserId: user.id,
      supplyRequestId: Number(row.id),
      supplyTaskTab: leadership ? 'inbox' : 'approved',
      text: outside(row) ? 'Заявка вне сметы ждёт решения · №' + row.id + ' · ' + row.project
        : 'Заявка №' + row.id + ' · ' + row.materialName + ' · ' + row.project
        + (leadership ? ' — утвердить' : ' — запросить КП'),
      time: '',
      read: false,
    })));
}
