import {buildSupplementaryAgreementDocContent as build} from './regulatoryDocumentBuilders';

test('номер из реестра, стороны и копейки сохраняются в соглашении', () => {
  const html = build(
    {id: 13, agreementNumber: 2, quantity: 2, price: 20.03, total: 40.06, description: '<Строка>'},
    {name: 'Проект А', customerName: 'Заказчик А', city: 'Город А'},
    {companyRequisites: {fullName: 'Подрядчик А', directorName: 'Директор А'}},
  );
  for (const expected of ['СОГЛАШЕНИЕ № 2', '20,03', '40,06 ₽', 'Заказчик А', 'Подрядчик А',
    'Директор А', 'Город А', '&lt;Строка&gt;']) expect(html).toContain(expected);
  expect(html).not.toContain('№ 13');
});
test('нет номера, сторон и даты — не подставляем id и текущую дату', () => {
  const html = build({id: 13});
  expect(html).toContain('№ ____');
  expect(html).toContain('20__ г.');
  expect(html).not.toContain('undefined');
});
