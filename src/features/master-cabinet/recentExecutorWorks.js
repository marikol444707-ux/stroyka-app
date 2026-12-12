const dayOf = (value) => String(value || '').split('T')[0];

const amountOf = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

function ownsJournal(work, user) {
  const userId = Number(user?.id);
  const masterId = Number(work?.masterId || work?.master_id);
  if (Number.isFinite(userId) && userId > 0 && masterId === userId) return true;
  const userName = String(user?.name || '').trim();
  const masterName = String(work?.masterName || work?.master_name || '').trim();
  return Boolean(userName) && masterName === userName;
}

function sameSubmission(journal, piece, userId) {
  return Number(piece?.staffId) === userId
    && piece?.description === journal?.description
    && dayOf(piece?.date) === dayOf(journal?.date);
}

export function recentExecutorWorks({ user, workJournal = [], piecework = [], limit = 5 } = {}) {
  const userId = Number(user?.id);
  const journal = (workJournal || []).filter((work) => ownsJournal(work, user));
  const matchedPiece = new Set();
  const rows = journal.map((work) => {
    const piece = (piecework || []).find((row) => sameSubmission(work, row, userId));
    if (piece) matchedPiece.add(piece);
    return {
      key: 'journal-' + (work.id ?? `${work.description}-${dayOf(work.date)}`),
      description: work.description || '',
      quantity: work.quantity,
      unit: work.unit,
      project: work.project || work.projectName || '',
      date: dayOf(work.date || work.confirmedAt),
      total: amountOf(work.executionTotal ?? work.execution_total ?? piece?.total ?? work.total),
      status: work.status || 'На проверке',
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
      total: amountOf(work.total),
      status: '',
    });
  });
  rows.sort((left, right) => String(right.date).localeCompare(String(left.date)));
  return rows.slice(0, limit);
}
