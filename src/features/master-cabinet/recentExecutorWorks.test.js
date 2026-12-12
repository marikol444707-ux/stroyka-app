import { recentExecutorWorks } from './recentExecutorWorks';

const user = { id: 9, name: 'Бригадир' };

test('recent works include the executor own submission that is still on review', () => {
  const rows = recentExecutorWorks({
    user,
    piecework: [],
    workJournal: [
      {
        id: 41,
        masterId: 9,
        description: 'Кладка перегородки',
        project: 'Лицей',
        date: '2026-12-12',
        quantity: 1,
        unit: 'м2',
        status: 'На проверке',
        executionTotal: 257,
      },
      {
        id: 42,
        masterId: 4,
        masterName: 'Другой',
        description: 'Чужая работа',
        status: 'На проверке',
        executionTotal: 900,
      },
    ],
  });

  expect(rows).toEqual([
    expect.objectContaining({
      description: 'Кладка перегородки',
      status: 'На проверке',
      total: 257,
      project: 'Лицей',
    }),
  ]);
});

test('a journal row and the same piecework row are shown once, newest first', () => {
  const rows = recentExecutorWorks({
    user,
    workJournal: [
      { id: 1, master_id: 9, description: 'Старая', date: '2026-12-01', status: 'Подтверждено', execution_total: 100 },
      { id: 2, masterName: 'Бригадир', description: 'Новая', date: '2026-12-11', status: '', executionTotal: 50 },
    ],
    piecework: [
      { id: 7, staffId: 9, description: 'Старая', date: '2026-12-01', total: 100, project: 'Лицей' },
      { id: 8, staffId: 9, description: 'Только сделка', date: '2026-12-10', total: 80, project: 'Склад', quantity: 2, unit: 'шт' },
    ],
  });

  expect(rows.map((row) => row.description)).toEqual(['Новая', 'Только сделка', 'Старая']);
  expect(rows.filter((row) => row.description === 'Старая')).toHaveLength(1);
  expect(rows[1]).toEqual(expect.objectContaining({ description: 'Только сделка', total: 80, status: '' }));
  expect(rows[0].status).toBe('На проверке');
});
