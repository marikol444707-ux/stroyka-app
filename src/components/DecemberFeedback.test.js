import {pricelistLoadMessage} from './ProjectBrigadeSelectedHeader';
import {archiveEstimateNotice} from '../features/estimates/estimateWorkflowActions';

test('пояснение при полной и частичной загрузке прайса', () => {
  expect(pricelistLoadMessage({added: 0, skipped: 2})).toBe('Все позиции уже в договоре (2)');
  expect(pricelistLoadMessage({added: 1, skipped: 2})).toBe('Добавлено 1, пропущено 2 как повторы');
});
test('уведомление об архиве начинается с нового абзаца', () => {
  expect(archiveEstimateNotice).toMatch(/^\?\n\nСтарая смета/);
});
