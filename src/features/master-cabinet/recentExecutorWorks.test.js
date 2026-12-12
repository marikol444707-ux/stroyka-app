import { recentExecutorWorks, workSummary, executorAmounts } from './recentExecutorWorks';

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

test('rejected work and missing prices cannot inflate the pending balance', () => {
  const rows = [
    {masterId: 9, status: 'Отклонено', executionTotal: '398,22', quantity: 2},
    {masterId: 9, status: 'На проверке', total: 800, executionTotal: 0},
  ];
  expect(workSummary(rows)).toEqual([
    {status: 'Отклонено', count: 1, total: 398.22, unpriced: 0},
    {status: 'На проверке', count: 1, total: 0, unpriced: 1},
  ]);
  expect(executorAmounts(rows[0]).price).toBe(199.11);
  expect(executorAmounts(rows[1]).total).toBeNull();
  expect(executorAmounts({executionPricePerUnit: 199.11, quantity: 2}).total).toBe(398.22);
  expect(recentExecutorWorks({user, workJournal: [{masterId: 10, masterName: user.name}]})).toEqual([]);
});
