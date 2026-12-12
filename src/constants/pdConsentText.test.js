import { PUBLIC_SITE_OPERATOR } from '../features/public-site/publicSiteContent';
import { PD_CONSENT_TEXT, PD_CONSENT_TEXT_VERSION, buildPdConsentDocument } from './pdConsentText';

const company = {
  fullName: 'ООО Ромашка',
  inn: '7701234567',
  ogrn: '1027700132195',
  legalAddress: 'Москва, ул. Пример, 1',
  email: 'office@example.ru',
};

const person = {
  fullName: 'Иванов Иван Иванович',
  address: 'Ставрополь, ул. Мира, 2',
  passportSeries: '0707',
  passportNumber: '123456',
  passportIssuedBy: 'ОВД Ленинского района',
  passportIssuedDate: '2014-05-12',
  passportDepartmentCode: '260-001',
};

test('employment consent keeps personnel records and fills the known parties', () => {
  const document = buildPdConsentDocument(
    { ...person, contractType: 'Трудовой договор' },
    { company, aiEnabled: true },
  );
  expect(document.variant).toBe('employment');
  expect(document.version).toBe(PD_CONSENT_TEXT_VERSION + ':employment');
  expect(document.html).toContain('Кадровый учёт');
  expect(document.html).toContain('ООО Ромашка');
  expect(document.html).toContain('7701234567');
  expect(document.html).toContain('1027700132195');
  expect(document.html).toContain('Москва, ул. Пример, 1');
  expect(document.html).toContain('Иванов Иван Иванович');
  expect(document.html).toContain('0707');
  expect(document.html).toContain('ОВД Ленинского района');
  expect(document.html).toContain('2014-05-12');
  expect(document.html).toContain(PUBLIC_SITE_OPERATOR.inn);
  expect(document.html).toContain(PUBLIC_SITE_OPERATOR.address);
  expect(document.html).toContain('ООО «Яндекс.Облако»');
  expect(document.html).toContain('Timeweb');
  expect(document.html).not.toContain('____');
});

test('civil contract consent drops personnel records and yandex when AI is off', () => {
  const html = PD_CONSENT_TEXT(
    { ...person, contractType: 'ГПХ' },
    { company, aiEnabled: false },
  );
  expect(html).not.toContain('Кадровый учёт');
  expect(html).not.toContain('Яндекс.Облако');
  expect(html).toContain('Для согласия не хватает:');
  expect(html).toContain('Timeweb');
  expect(html).not.toContain('____');
});

test('missing identity is listed instead of a blank line', () => {
  const document = buildPdConsentDocument({}, { company: {}, aiEnabled: null });
  expect(document.missing).toEqual(expect.arrayContaining([
    'ФИО',
    'адрес регистрации',
    'полное наименование компании-оператора',
    'ИНН компании-оператора',
    'включена ли у компании функция ИИ',
  ]));
  expect(document.html).toContain('Для согласия не хватает:');
  expect(document.html).not.toContain('____');
});
