const dayOf = (value) => String(value || '').split('T')[0];

const number = value => {
  const n = Number(String(value ?? '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
const money = value => Math.round((value + Number.EPSILON) * 100) / 100;

export function executorAmounts(work) {
  const quantity = number(work.quantity);
  const rate = number(work.executionPricePerUnit ?? work.execution_price_per_unit);
  const saved = number(work.executionTotal ?? work.execution_total);
  // Never substitute a customer's price or total for the executor's pay.
  const total = saved > 0 ? money(saved) : rate > 0 ? money(rate * quantity) : null;
  const price = rate > 0 ? rate : total && quantity > 0 ? total / quantity : null;
  return { total, price };
}

export const workStatus = work => String(work.status || '').trim() || 'На проверке';

export function workSummary(works) {
  const groups = new Map();
  for (const work of works) {
    const status = workStatus(work);
    const group = groups.get(status) || {status, count: 0, total: 0, unpriced: 0};
    const {total} = executorAmounts(work);
    group.count++;
    if (total == null) group.unpriced++;
    else group.total = money(group.total + total);
    groups.set(status, group);
  }
  return [...groups.values()];
}

export function ownsJournal(work, user) {
  const userId = Number(user?.id);
  const masterId = Number(work?.masterId || work?.master_id);
  if (masterId > 0) return masterId === userId;
  const userName = String(user?.name || '').trim();
  const masterName = String(work?.masterName || work?.master_name || '').trim();
  return Boolean(userName) && masterName === userName;
}

function sameSubmission(journal, piece, userId) {
  return Number(piece?.staffId) === userId
    && (piece.workJournalId || piece.work_journal_id
      ? Number(piece.workJournalId || piece.work_journal_id) === Number(journal.id)
      : piece.description === journal.description && dayOf(piece.date) === dayOf(journal.date)
        && (!piece.project || !journal.project || piece.project === journal.project));
}

export function recentExecutorWorks({ user, workJournal = [], piecework = [], limit = 5 } = {}) {
  const userId = Number(user?.id);
  const journal = (workJournal || []).filter((work) => ownsJournal(work, user));
  const matchedPiece = new Set();
  const rows = journal.map((work) => {
    const piece = (piecework || []).find((row) => !matchedPiece.has(row) && sameSubmission(work, row, userId));
    if (piece) matchedPiece.add(piece);
    return {
      key: 'journal-' + (work.id ?? `${work.description}-${dayOf(work.date)}`),
      description: work.description || '',
      quantity: work.quantity,
      unit: work.unit,
      project: work.project || work.projectName || '',
      date: dayOf(work.date || work.confirmedAt),
      ...executorAmounts(work),
      status: workStatus(work),
      issuedSource: work.issuedSource || work.sourceType || '',
    };
  });
  (piecework || []).forEach((work) => {
    if (Number(work?.staffId) !== userId || matchedPiece.has(work)) return;
    rows.push({
      key: 'piece-' + (work.id ?? work.description),
      description: work.description || '',
      quantity: work.quantity,
      unit: work.unit,
      project: work.project || '',
      date: dayOf(work.date),
      ...executorAmounts({quantity: work.quantity, executionTotal: work.total}),
      status: '',
    });
  });
  rows.sort((left, right) => String(right.date).localeCompare(String(left.date)));
  return rows.slice(0, limit);
}
