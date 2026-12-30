export const auditEntityLabel = type => type === 'hidden_works_act' ? 'АОСР' : type;

export const auditDescription = row => {
  if (row?.action === 'customer_confirm' && row.entityType === 'hidden_works_act') {
    return 'Акт скрытых работ';
  }
  if (row?.action !== 'customer_decision') return row?.description || '';
  try {
    const data = JSON.parse(row.description);
    if (data?.decision === 'approve') return 'Заказчик согласовал допработу';
    if (data?.decision === 'reject') return 'Заказчик отклонил допработу';
  } catch {
    // Historical text without a machine-readable decision.
  }
  return 'Решение заказчика сохранено';
};

const labels = {
  site_confirm:'Подтверждение объёма на объекте',
  access_enabled:'Доступ включён', confirm_prorab:'Подтверждение заявки прорабом',
  combine:'Объединение заявок', login_unlocked:'Вход разблокирован',
  rfq_dispatch_failed:'Ошибка рассылки запросов КП', request_kp:'Запрос коммерческого предложения',
  reject:'Отклонение', approve:'Утверждение', login:'Вход', logout:'Выход',
  access_update:'Изменение прав доступа', approve_director:'Утверждение директором',
  assign_estimate_work:'Назначение работы по смете', company_data_export:'Выгрузка данных компании',
  create:'Создание записи', update:'Изменение записи', delete:'Удаление записи',
  deactivate:'Отключение доступа', director_agent:'Помощник директора',
  estimate_delete:'Удаление сметы', invite_created:'Создание приглашения',
  invite_revoked:'Отзыв приглашения', pd_contract:'Договор о персональных данных',
  customer_confirm:'Подтверждение заказчиком',
  customer_offer:'Передача допработы заказчику', customer_decision:'Решение заказчика',
  price_change:'Изменение цены', status_change:'Изменение статуса', cancel:'Отмена записи',
};
export const auditActionLabel = code => Object.prototype.hasOwnProperty.call(labels,code) ? labels[code] : /[а-яё]/i.test(code || '') ? code : 'Действие в системе';
