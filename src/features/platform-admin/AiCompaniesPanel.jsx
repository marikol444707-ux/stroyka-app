import { AI_LABELS, isCommercial } from './portfolio';

const ROLE_LABELS = {
  account_owner: 'Владелец аккаунта',
  account_admin: 'Админ аккаунта',
  директор: 'Директор',
  зам_директора: 'Заместитель',
  бухгалтер: 'Бухгалтер',
};

function roleText(rows) {
  if (!Array.isArray(rows) || !rows.length) return 'нет сведений';
  return rows.map(item => {
    const name = ROLE_LABELS[item.role] || item.role;
    return name + ': ' + Number(item.active || 0) + ' активных / ' + Number(item.total || 0);
  }).join(' · ');
}

function companyLimit(companyValue, tariffValue) {
  if (companyValue === null) return null;
  if (companyValue === undefined || companyValue === '') return tariffValue;
  return companyValue;
}

function limitText(value) {
  if (value === null || value === 0 || value === '0') return 'без ограничения';
  if (value === undefined || value === '') return 'нет сведений';
  return Number(value) > 0 ? String(value) : 'без ограничения';
}

export default function AiCompaniesPanel({ companies = [], tariffs = [], C = {}, card = {} }) {
  const catalog = Object.fromEntries((tariffs || []).map(item => [item.id, item]));
  const rows = companies.filter(isCommercial);
  return (
    <section className="owner-finder" aria-label="ИИ компаний">
      <h2>ИИ компаний</h2>
      <p>
        Для каждой клиентской компании видны роли, лимиты тарифа и состояние помощника.
        Отключение помощника сохраняет ручную работу: сметы, склад, документы и деньги остаются доступны.
        Включает и выключает помощника директор компании.
      </p>
      {rows.length === 0 && <p role="status">Клиентских компаний пока нет</p>}
      <div className="ai-company-list">
        {rows.map(company => {
          const tariff = catalog[company.plan] || {};
          return (
            <article key={company.id} style={{ ...card, padding: '12px' }}>
              <b>{company.name} · ID {company.id}</b>
              <dl>
                <div>
                  <dt>Помощник</dt>
                  <dd>{AI_LABELS[company.ai_feature_state] || AI_LABELS.unknown}</dd>
                </div>
                <div>
                  <dt>Роли</dt>
                  <dd>{roleText(company.users_by_role)}</dd>
                </div>
                <div>
                  <dt>Лимит сотрудников</dt>
                  <dd>{limitText(companyLimit(company.max_users, tariff.maxUsers))}</dd>
                </div>
                <div>
                  <dt>Лимит объектов</dt>
                  <dd>{limitText(companyLimit(company.max_projects, tariff.maxProjects))}</dd>
                </div>
                <div>
                  <dt>OCR в месяц</dt>
                  <dd>{limitText(tariff.ocrPages)}</dd>
                </div>
              </dl>
              <small style={{ color: C.textSec }}>
                {company.ai_feature_state === 'disabled'
                  ? 'Помощник отключён. Ручные операции компании не блокируются.'
                  : 'Состояние помощника не меняет ручной доступ к данным компании.'}
              </small>
            </article>
          );
        })}
      </div>
    </section>
  );
}
