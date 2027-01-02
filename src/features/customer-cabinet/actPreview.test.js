import { buildCustomerActPreview } from './actPreview';

test.each(['ks2', 'ks3'])('the %s preview preserves cents and escapes all displayed terms', kind => {
  const result = buildCustomerActPreview({ name: '<script>bad()</script>' }, {
    sourceItems: [{ description: '<img src=x onerror=bad()>', unit: '<svg>', quantity: 1, pricePerUnit: 10.25, total: 10.25 }],
    additionalVolumeItems: [], outsideEstimateItems: [{ description: 'Extra', quantity: 1, pricePerUnit: 3.12, total: 3.12 }],
  }, kind);
  expect(result).toContain('13,37');
  expect(result).toContain('&lt;script&gt;');
  expect(result).not.toContain('<img');
  expect(result).not.toContain('<svg>');
  expect(result).toContain('Предварительный расчёт');
});


test.each(['ks2', 'ks3'])('the %s preview keeps table columns separated and scrollable', kind => {
  const result = buildCustomerActPreview({ name: 'Школа' }, {
    sourceItems: [{ description: 'Штукатурка стен', unit: 'м2', quantity: 12.5, pricePerUnit: 100, total: 1250 }],
    additionalVolumeItems: [], outsideEstimateItems: [],
  }, kind);
  expect(result).toContain('class="customer-ks-scroll"');
  expect(result).toContain('class="customer-ks-table"');
  expect(result).toContain('padding:8px 10px');
  expect(result).toContain('горизонтальная прокрутка');
  expect(result).toContain('Штукатурка стен');
});

test('preview explains excluded unlinked work', () => {
  const result = buildCustomerActPreview({ name: 'Site' }, {
    sourceItems: [{ description: 'Linked', unit: 'м2', quantity: 1, pricePerUnit: 100, total: 100 }],
    additionalVolumeItems: [], outsideEstimateItems: [],
    excludedEntries: ['314'],
  }, 'ks2');
  expect(result).toContain('role="alert"');
  expect(result).toContain('№314');
  expect(result).toContain('Частичный расчёт');
});
