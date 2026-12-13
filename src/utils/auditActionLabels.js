const labels = {
  access_update:'Изменение прав доступа', approve_director:'Утверждение директором',
  assign_estimate_work:'Назначение работы по смете', company_data_export:'Выгрузка данных компании',
  create:'Создание записи', update:'Изменение записи', delete:'Удаление записи',
  deactivate:'Отключение доступа', director_agent:'Помощник директора',
  estimate_delete:'Удаление сметы', invite_created:'Создание приглашения',
  invite_revoked:'Отзыв приглашения', pd_contract:'Договор о персональных данных',
  customer_offer:'Передача допработы заказчику', customer_decision:'Решение заказчика',
  price_change:'Изменение цены', status_change:'Изменение статуса', cancel:'Отмена записи',
};
export const auditActionLabel = code => Object.prototype.hasOwnProperty.call(labels,code) ? labels[code] : code;
