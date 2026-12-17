import { positiveStoredId } from '../features/estimates/projectEstimateOwnership';

export const hiddenActForJournalWork = (work, hiddenActs = []) => {
  const id = positiveStoredId(work?.id);
  if (id === null || !work.project?.trim() || !Array.isArray(hiddenActs)) return null;
  const matches = hiddenActs.filter(act => (
    positiveStoredId(act?.workJournalId) === id && act.projectName === work.project
  ));
  return matches.length === 1 ? matches[0] : null;
};

export const actStatusForJournalWork = (work, hiddenActs = []) => {
  if (!work?.hiddenWork) return null;
  const act = hiddenActForJournalWork(work, hiddenActs);
  if (!act) return { status: 'none', icon: '❓', tip: 'Нет однозначной связи с АОСР' };
  if (act.status === 'Подписан') return { status: 'signed', icon: '✅', tip: 'АОСР подписан', act };
  return { status: 'draft', icon: '⏳', tip: 'АОСР черновик — ждёт подписей', act };
};
