import { formatRuDate } from '../../utils/ruDate';

const REVIEW_ROLES = new Set(['прораб', 'директор', 'зам_директора', 'главный_инженер']);
const LEADER_ROLES = new Set(['директор', 'зам_директора', 'главный_инженер']);

const positiveId = value => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
};

const sameText = (left, right) => String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase();

function rowCompanyId(row) {
  return positiveId(row?.companyId ?? row?.company_id);
}

function allowedCompanyIds(user, companyContext) {
  const ids = new Set();
  const selected = positiveId(companyContext?.selectedCompanyId ?? companyContext?.companyId);
  if (selected) ids.add(selected);
  const own = positiveId(user?.companyId ?? user?.company_id);
  if (own) ids.add(own);
  const memberships = Array.isArray(companyContext?.companies) ? companyContext.companies : [];
  memberships.forEach(item => {
    const id = positiveId(item?.companyId ?? item?.company_id);
    if (id) ids.add(id);
  });
  return ids;
}

function companyAllowed(row, user, companyContext) {
  const rowCompany = rowCompanyId(row);
  if (!rowCompany) return false;
  const allowed = allowedCompanyIds(user, companyContext);
  if (!allowed.size) return false;
  const selected = positiveId(companyContext?.selectedCompanyId ?? companyContext?.companyId);
  if (companyContext?.mode === 'company' && selected) return rowCompany === selected;
  return allowed.has(rowCompany);
}

function addressedToUser(row, user) {
  if (LEADER_ROLES.has(user.role)) return true;
  if (user.role !== 'прораб') return false;
  const responsible = String(row.responsibleItr || row.responsible_itr || '').trim();
  if (!responsible) return true;
  return sameText(responsible, user.name);
}

export async function loadAllPendingMasterReports(loadPage, { pageLimit = 200, maxPages = 50 } = {}) {
  const rows = [];
  const seen = new Set();
  const limit = Number(pageLimit) > 0 ? Number(pageLimit) : 200;
  for (let page = 0; page < maxPages; page += 1) {
    const offset = page * limit;
    const batch = await loadPage({ status: 'На проверке', limit, offset });
    const list = Array.isArray(batch) ? batch : [];
    list.forEach(row => {
      const id = row && row.id;
      if (id != null) {
        if (seen.has(id)) return;
        seen.add(id);
      }
      rows.push(row);
    });
    if (list.length < limit) break;
  }
  return rows;
}

export function buildPendingMasterReportNotifications({
  user,
  workJournal = [],
  companyContext = null,
} = {}) {
  if (!user || !REVIEW_ROLES.has(user.role)) return [];
  const userId = positiveId(user.id);
  return (Array.isArray(workJournal) ? workJournal : [])
    .filter(row => {
      if (String(row?.status || '') !== 'На проверке') return false;
      if (!companyAllowed(row, user, companyContext)) return false;
      const masterId = positiveId(row.masterId ?? row.master_id);
      if (userId && masterId && userId === masterId) return false;
      return addressedToUser(row, user);
    })
    .sort((left, right) => Number(right?.id || 0) - Number(left?.id || 0))
    .slice(0, 20)
    .map(row => ({
      id: 'master-report:' + row.id,
      type: 'work',
      read: false,
      recipientUserId: user.id,
      time: formatRuDate(row.date || ''),
      text: ({бригадир:'Бригадир',субподрядчик:'Субподрядчик',мастер:'Мастер'}[row.masterRole] || 'Исполнитель') + ' ' + (row.masterName || row.master_name || '—')
        + ' сдал отчёт «' + (row.description || 'работа')
        + '» по объекту «' + (row.project || '—') + '». ' + (row.comment ? row.comment + ' ' : '') + 'Откройте журнал и проверьте.',
    }));
}
