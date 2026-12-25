const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
export const conditions = { as_recorded: 'Соответствует учёту', missing: 'Не найден', damaged: 'Повреждён', found: 'Найден' };
export const actions = { create: 'Начало сверки', save: 'Сохранён пересчёт', submit: 'Передано на проверку', return: 'Возвращено на пересчёт', cancel: 'Отменено', approve: 'Утверждено' };

export function rowAdjustment(row, adjustments) {
  return row?.adjustment || (adjustments || []).find(item => item.key === row?.key) || null;
}

export function toolDiscrepancyRows(rows) {
  return (rows || []).filter(row => row.kind === 'tool' && row.condition && row.condition !== 'as_recorded');
}

export function emptyAdjustmentNotice(data) {
  if ((data?.adjustments || []).length) return '';
  if (toolDiscrepancyRows(data?.rows).length) {
    return 'Корректировок остатков материалов нет. Расхождения по инструменту требуют отдельной операции.';
  }
  return 'Расхождений нет: корректировка остатка не создавалась.';
}

export function buildInventoryReport(data) {
  const { inventory, rows, history } = data;
  const company = inventory.company || {};
  const companyName = company.fullName || company.shortName || 'Реквизиты организации не зафиксированы';
  const created = history.find(event => event.action === 'create');
  const approved = [...history].reverse().find(event => event.action === 'approve');
  const isApproved = inventory.state === 'approved';
  const applied = data.adjustments || [];
  return `<h2>Ведомость инвентаризации №${escape(inventory.id)}</h2>
    <p style="text-align:center;font-weight:700;color:${isApproved ? '#166534' : '#92400e'}">${isApproved ? 'Утверждённая ведомость' : 'Черновик — не утверждён'}</p>
    <p><b>Организация:</b> ${escape(companyName)}${company.inn ? ` · ИНН ${escape(company.inn)}` : ''}<br><small>${company.id ? 'Зафиксирована при начале сверки' : 'Историческая запись: организация не была зафиксирована'}</small></p>
    <p><b>Место пересчёта:</b> ${escape(inventory.project)} · ${escape(inventory.date)}<br>Статус: ${escape(inventory.status)}<br>Создал: ${escape(inventory.createdBy || inventory.created_by)}<br>${escape(inventory.notes)}</p>
    <table border="1" cellpadding="6" style="width:100%;border-collapse:collapse"><thead><tr><th>Позиция</th><th>По учёту</th><th>Факт</th><th>Расхождение / причина</th></tr></thead><tbody>
    ${rows.map(row => {
      const adjustment = rowAdjustment(row, applied);
      return `<tr><td>${escape(row.name)}<br>${escape(row.inventoryNumber || row.package)}</td><td>${escape(row.kind === 'tool' ? `${row.status} · ${row.holderName || ''}` : `${row.expected ?? '—'} ${row.unit || ''}`)}</td><td>${escape(row.kind === 'tool' ? conditions[row.condition] || 'Не проверено' : row.actual ?? 'Не пересчитано')}</td><td>${escape(row.difference ?? '')}<br>${escape(row.reason || row.notes)}${adjustment ? `<br>Корректировка: ${escape(adjustment.delta)} ${escape(row.unit || '')}<br>Остаток до проведения: ${escape(adjustment.before)} · после проведения: ${escape(adjustment.after)}` : ''}</td></tr>`;
    }).join('')}
    </tbody></table>${isApproved ? `<h3>Применённые корректировки остатка</h3>${applied.length ? applied.map(item => `<p>${escape(item.key)}: ${escape(item.delta)} · ${escape(item.before)} → ${escape(item.after)} · ${escape(item.actorName)}${item.reason ? ` · ${escape(item.reason)}` : ''}</p>`).join('') : `<p>${escape(emptyAdjustmentNotice(data))}</p>`}` : ''}<h3>История решений</h3>
    ${history.map(event => `<p>${escape(actions[event.action])} · ${escape(event.actorName)} · ${escape(event.createdAt)}<br>${escape(event.reason)}</p>`).join('')}
    <p>Расхождения по инструменту требуют отдельной операции в истории ответственности. Денежное возмещение этой ведомостью не назначается.</p>
    <p style="margin-top:36px">Провёл пересчёт: ${escape(created?.actorName || inventory.createdBy || inventory.created_by || '____________________')} &nbsp; Утвердил: ${escape(approved?.actorName || '____________________')}</p>
    <p><small>Если ведомость подписана на бумаге, сохраните скан в разделе «Настройки → Документы» выбранной компании.</small></p>`;
}
