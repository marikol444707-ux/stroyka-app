import { PUBLIC_SITE_OPERATOR } from '../features/public-site/publicSiteContent';

export const PD_CONSENT_TEXT_VERSION = 'pd-consent-lawyer-2026-12-12';

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const text = (value) => String(value ?? '').trim();

export function consentVariantOf(subject) {
  const explicit = text(subject?.consentVariant || subject?.variant);
  if (explicit === 'employment' || explicit === 'contractor') return explicit;
  const type = text(subject?.contractType || subject?.employmentType || subject?.contractorType).toLowerCase();
  if (!type) return '';
  if (type.includes('труд') || type === 'тд') return 'employment';
  if (type.includes('гпх') || type.includes('нпд') || type.includes('самозан') || type.includes('подряд') || type.includes('исполн')) {
    return 'contractor';
  }
  return '';
}

function isNpd(subject) {
  const type = text(subject?.contractType || subject?.employmentType || subject?.contractorType).toLowerCase();
  return type.includes('нпд') || type.includes('самозан');
}

function subjectName(subject) {
  const parts = [subject?.lastName, subject?.firstName, subject?.middleName].map(text).filter(Boolean);
  return text(subject?.fullName || subject?.name) || parts.join(' ');
}

function subjectAddress(subject) {
  return text(subject?.address || subject?.registrationAddress || subject?.registration_address);
}

function passportLine(subject) {
  const series = text(subject?.passportSeries || subject?.passport_series);
  const number = text(subject?.passportNumber || subject?.passport_number);
  if (series && number) return `серия ${series} № ${number}`;
  return text(subject?.passport);
}

function collectMissing(subject, company, variant, aiEnabled) {
  const missing = [];
  if (!subjectName(subject)) missing.push('ФИО');
  if (!subjectAddress(subject)) missing.push('адрес регистрации');
  if (!passportLine(subject)) missing.push('паспорт: серия и номер');
  if (!text(subject?.passportIssuedBy || subject?.passport_issued_by)) missing.push('кем выдан паспорт');
  if (!text(subject?.passportIssuedDate || subject?.passport_issued_date)) missing.push('дата выдачи паспорта');
  if (!text(subject?.passportDepartmentCode || subject?.passport_department_code)) missing.push('код подразделения паспорта');
  if (!variant) missing.push('тип договора: работник (трудовой) или исполнитель (ГПХ/НПД)');
  const operatorName = text(company?.fullName || company?.name);
  if (!operatorName) missing.push('полное наименование компании-оператора');
  if (!text(company?.inn)) missing.push('ИНН компании-оператора');
  if (!text(company?.ogrn)) missing.push('ОГРН компании-оператора');
  if (!text(company?.legalAddress || company?.address)) missing.push('адрес компании-оператора');
  if (!text(company?.email)) missing.push('email компании для отзыва согласия');
  if (!text(PUBLIC_SITE_OPERATOR.address)) missing.push('адрес ИП Буцыкина Н. С.');
  missing.push('полное наименование и адрес хостинга Timeweb по договору');
  if (aiEnabled == null) missing.push('включена ли у компании функция ИИ');
  if (aiEnabled === true) missing.push('адрес ООО «Яндекс.Облако»');
  return missing;
}

function known(value, label) {
  const filled = text(value);
  return filled ? `<b>${esc(filled)}</b>` : esc(label);
}

export function buildPdConsentDocument(subject = {}, context = {}) {
  const company = context.company || {};
  const variant = consentVariantOf(subject);
  const employment = variant === 'employment';
  const npd = !employment && isNpd(subject);
  const aiEnabled = context.aiEnabled;
  const missing = collectMissing(subject, company, variant, aiEnabled);
  const operatorName = text(company.fullName || company.name);
  const operatorAddress = text(company.legalAddress || company.address);
  const contractWord = employment ? 'трудового' : 'гражданско-правового';
  const payWord = employment ? 'заработной платы' : 'вознаграждения';
  const purposes = [
    `1.1. Заключение и исполнение ${contractWord} договора: подготовка договора, актов, нарядов, учёт выполненных работ, расчёт и выплата ${payWord}.`,
    '1.2. Исполнение обязанностей налогового агента и страхователя, бухгалтерский и налоговый учёт' + (npd ? ' (для плательщика НПД — проверка статуса и учёт чеков).' : '.'),
    '1.3. Предоставление доступа к облачной системе «СтройКа» для работы на объектах Оператора.',
    '1.4. Передача ФИО и номера телефона поставщикам материалов, когда субъект назначен принимающим поставку на объекте Оператора.',
  ];
  if (employment) {
    purposes.push('1.6. Кадровый учёт: ведение личного дела, табеля, приказов и иных кадровых документов.');
  }
  const dataItems = [
    'ФИО',
    employment ? 'дата рождения' : '',
    'паспортные данные (серия, номер, кем и когда выдан, код подразделения)',
    'адрес регистрации',
    'ИНН',
    !npd ? 'СНИЛС' : '',
    'номер телефона',
    'email',
    'банковские реквизиты (номер счёта, банк, БИК)',
    'специализация / должность',
    'сведения о выполненных работах, начислениях, выплатах и удержаниях',
    npd ? 'статус плательщика НПД' : '',
  ].filter(Boolean);
  const processors = [
    `<li><b>${esc(PUBLIC_SITE_OPERATOR.name)}</b>, ИНН ${esc(PUBLIC_SITE_OPERATOR.inn)}, ОГРНИП ${esc(PUBLIC_SITE_OPERATOR.ogrnip)}, адрес: ${known(PUBLIC_SITE_OPERATOR.address, 'адрес указан в списке незаполненных полей')} — предоставление облачной системы «СтройКа», хранение данных, техническая поддержка;</li>`,
    '<li>хостинг Timeweb — серверы и хранилище в РФ. Полное наименование и адрес по договору указаны в списке незаполненных полей.</li>',
  ];
  if (aiEnabled === true) {
    processors.push('<li><b>ООО «Яндекс.Облако»</b> (РФ) — распознавание документов. Паспортные данные и банковские реквизиты не передаются. Адрес указан в списке незаполненных полей. Обработчик подключается, только если Оператор включил функцию ИИ.</li>');
  }
  const banner = missing.length
    ? '<div role="alert"><b>Для согласия не хватает:</b> ' + missing.map(esc).join(', ') + '. Заполните эти поля в карточке и в реквизитах компании — в тексте не останется пустых мест.</div>'
    : '';
  const variantLabel = employment
    ? 'работник по трудовому договору'
    : (variant === 'contractor' ? 'исполнитель по гражданско-правовому договору / плательщик НПД' : 'вариант договора указан в списке незаполненных полей');
  const html = ''
    + '<h2 style="text-align:center">СОГЛАСИЕ НА ОБРАБОТКУ ПЕРСОНАЛЬНЫХ ДАННЫХ</h2>'
    + `<p style="text-align:center">Версия формы: ${esc(PD_CONSENT_TEXT_VERSION)}</p>`
    + banner
    + `<p><b>Вариант:</b> ${esc(variantLabel)}</p>`
    + `<p>Я, ${known(subjectName(subject), 'ФИО указано в списке незаполненных полей')},`
    + ` адрес: ${known(subjectAddress(subject), 'адрес регистрации указан в списке незаполненных полей')},`
    + ` паспорт: ${known(passportLine(subject), 'серия и номер паспорта указаны в списке незаполненных полей')},`
    + ` выдан ${known(subject?.passportIssuedBy || subject?.passport_issued_by, 'кем выдан — в списке незаполненных полей')},`
    + ` ${known(subject?.passportIssuedDate || subject?.passport_issued_date, 'дата выдачи — в списке незаполненных полей')},`
    + ` код подразделения ${known(subject?.passportDepartmentCode || subject?.passport_department_code, 'код подразделения — в списке незаполненных полей')}.</p>`
    + '<p>В соответствии со ст. 9 Федерального закона от 27.07.2006 № 152-ФЗ «О персональных данных» свободно, своей волей и в своём интересе даю согласие:</p>'
    + `<p><b>оператору</b> — ${known(operatorName, 'наименование компании указано в списке незаполненных полей')},`
    + ` ИНН ${known(company.inn, 'ИНН указан в списке незаполненных полей')},`
    + ` ОГРН ${known(company.ogrn, 'ОГРН указан в списке незаполненных полей')},`
    + ` адрес: ${known(operatorAddress, 'адрес компании указан в списке незаполненных полей')} (далее — Оператор)</p>`
    + '<p>на обработку моих персональных данных на следующих условиях.</p>'
    + '<h3>1. Цели обработки</h3>'
    + purposes.map((item) => `<p>${esc(item)}</p>`).join('')
    + '<h3>2. Перечень персональных данных</h3>'
    + `<p>${esc(dataItems.join('; '))}.</p>`
    + '<h3>3. Лица, которым поручается обработка</h3>'
    + '<p>Обработка поручается:</p><ul>' + processors.join('') + '</ul>'
    + '<p>Данные хранятся в базах данных на территории РФ. Трансграничная передача не осуществляется.</p>'
    + '<h3>4. Перечень действий и способы обработки</h3>'
    + '<p>Сбор, запись, систематизация, накопление, хранение, уточнение (обновление, изменение), извлечение, использование, передача (предоставление, доступ) лицам, указанным в разделе 3, поставщикам (п. 1.4), государственным органам и фондам в случаях, предусмотренных законом, блокирование, удаление, уничтожение. Обработка смешанная: с использованием средств автоматизации (облачная система «СтройКа») и без них.</p>'
    + '<h3>5. Срок действия и отзыв</h3>'
    + `<p>5.1. Согласие действует с даты подписания в течение срока ${contractWord} договора и 5 лет после его окончания либо до отзыва.</p>`
    + `<p>5.2. Согласие можно отозвать письменным заявлением Оператору по адресу ${known(operatorAddress, 'адрес указан в списке незаполненных полей')} или на email ${known(company.email, 'email указан в списке незаполненных полей')}. После отзыва Оператор прекращает обработку и уничтожает персональные данные в течение 30 дней, кроме случаев, когда обработка продолжается без согласия на основаниях, предусмотренных законом (п. 2–11 ч. 1 ст. 6, ч. 2 ст. 9 152-ФЗ), например хранение бухгалтерских и налоговых документов.</p>`
    + '<p>5.3. Мне разъяснены мои права по ст. 14 152-ФЗ.</p>'
    + `<p>Дата подписания и подпись: ${esc(subjectName(subject) || 'ФИО')}.</p>`
    + '<p>Подпись собственноручная либо электронная подпись в соответствии с законом.</p>';
  return { html, missing, variant, version: PD_CONSENT_TEXT_VERSION + (variant ? ':' + variant : '') };
}

export const PD_CONSENT_TEXT = (subject, context) => buildPdConsentDocument(subject, context).html;
