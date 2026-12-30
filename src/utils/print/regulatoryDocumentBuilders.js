import { POSITION_INSTRUCTIONS } from '../../constants/documentTemplates';
import { EXPENSE_CATEGORIES } from '../../constants/catalogs';
import { companyTitle, formatPrescriptionDate } from '../printDocumentShared';
import { selectRegulatoryRecords } from '../regulatoryRecordScope';
import { qualityJournalOwnerId } from '../projectObjectLinksUtils';
import { docEsc } from '../documentFormatUtils';
import { executiveDraftNote, executiveOrganization, executiveScopeWarning } from './executiveDraftScope';
import { resolveQualityJournalProject, selectQualityJournalRows } from '../qualityJournalScope';
import { formatMoney, formatRub } from '../formatMoney';

const confirmedDraftProfile = (source, profile) => {
  const owner=qualityJournalOwnerId(source,'companyId','company_id');
  const profileOwner=qualityJournalOwnerId(profile,'companyId','company_id');
  return owner !== null && profileOwner === owner ? profile : null;
};
const draftText = value => docEsc(String(value ?? '').trim() || '____________');
const acceptanceHeader = (project, context, form, code, title) => {
  const profile=confirmedDraftProfile(project,context.companyRequisites);
  if (qualityJournalOwnerId(project,'id')===null || qualityJournalOwnerId(project,'companyId','company_id')===null) return null;
  let html = '<h3 style="text-align:center;margin:6px 0">Черновик по форме № '+form+' · ОКУД '+code+'</h3>';
  html += '<h2 style="text-align:center;margin:0 0 4px">'+title+'</h2>';
  html += '<p style="text-align:center;font-size:11px;color:#444">Ориентир формы: Постановление Госкомстата России от 30.10.1997 № 71а</p>'+executiveDraftNote;
  html += '<p>№ документа: ____________ &nbsp; Дата составления: ____________ &nbsp; Дата подписания: ____________</p>';
  html += '<p>Объект: '+draftText(project.name)+' · Адрес: '+draftText(project.address)+' · Населённый пункт: '+draftText(project.city)+'</p>';
  html += '<p>Заказчик: '+draftText(project.client)+' · Подрядчик: '+draftText(profile?.fullName || profile?.shortName)
    +' · ОКПО: '+draftText(profile?.okpo)+'</p>';
  if (!profile) html += '<p role="status">Принадлежность реквизитов подрядчика не подтверждена — заполните их после проверки выбранной компании.</p>';
  return html;
};

export const buildKS14DocContent = (project = {}, context = {}) => {
  let html=acceptanceHeader(project,context,'КС-14','0322004','АКТ ПРИЁМКИ ЗАКОНЧЕННОГО СТРОИТЕЛЬСТВОМ ОБЪЕКТА ПРИЁМОЧНОЙ КОМИССИЕЙ');
  if (html===null) return executiveScopeWarning;
  html += '<p>Основание назначения комиссии, номер и дата: __________________</p>';
  html += '<p>Договор, проектная документация, разрешения (при применимости): __________________</p>';
  html += '<p>Фактические сроки начала и окончания работ: __________________</p>';
  html += '<p>Показатели объекта, результаты осмотра, испытаний, замечания и приложения: __________________</p>';
  html += '<p>Стоимость по документам приёмки: __________________</p>';
  html += '<p><b>Решение приёмочной комиссии:</b> __________________</p>';
  html += '<p>Председатель комиссии — должность, ФИО, основание полномочий, подпись: __________________</p>';
  html += '<p>Члены комиссии — должности, ФИО, основания полномочий, подписи: __________________</p>';
  return html + '<p>Состав комиссии и решение заполняются по фактическим документам; разрешение на ввод этим черновиком не подтверждается.</p>';
};

export const buildIGDDocContent = (projectName, context = {}) => {
  const { companyRequisites = {}, companyName = '' } = context;
  const orgName = companyTitle(companyRequisites, companyName);
  let html = '<h2 style="text-align:center;margin:8px 0">ИСПОЛНИТЕЛЬНАЯ ГЕОДЕЗИЧЕСКАЯ ДОКУМЕНТАЦИЯ</h2>';
  html += '<p style="text-align:center;font-size:11px;color:#444">по СП 126.13330 «Геодезические работы в строительстве»</p>';
  html += `<p style="font-size:12px"><b>Объект:</b> ${docEsc(projectName)}</p>`;
  html += `<p style="font-size:12px"><b>Подрядчик:</b> ${docEsc(orgName)}</p>`;
  html += '<h3 style="margin-top:14px;font-size:13px">Перечень исполнительных схем (составляется геодезистом):</h3>';
  html += '<ul style="font-size:12px;line-height:1.7">';
  html += '<li>Схема расположения главных осей здания</li>';
  html += '<li>Схема расположения свай / фундамента (с отклонениями от проекта)</li>';
  html += '<li>Высотная схема цоколя и фундаментной плиты</li>';
  html += '<li>Схема расположения колонн каждого этажа</li>';
  html += '<li>Схема геодезической разбивки внутренних осей</li>';
  html += '<li>Поэтажные планы с фактическими размерами</li>';
  html += '<li>Профиль наружных сетей</li>';
  html += '<li>Сводный план фактического положения объекта на участке</li>';
  html += '</ul>';
  html += '<p style="font-size:11px;color:#666;margin-top:14px">⚠️ Схемы выполняются на бумаге/AutoCAD по СП 126.13330.2017. Должны содержать: фактические координаты, отметки, отклонения от проекта, подписи геодезиста и прораба.</p>';
  html += '<div style="margin-top:30px;display:grid;grid-template-columns:1fr 1fr;gap:20px">';
  html += '<div><div style="font-size:11px;font-weight:600;margin-bottom:30px">Геодезист:</div><div style="border-bottom:1px solid #333;min-height:18px"></div></div>';
  html += '<div><div style="font-size:11px;font-weight:600;margin-bottom:30px">Производитель работ:</div><div style="border-bottom:1px solid #333;min-height:18px"></div></div>';
  html += '</div>';
  return html;
};

export const buildM2DocContent = (supplier, items = [], projectName, recipientName, recipientPassport, context = {}) => {
  const { companyRequisites = {}, companyName = '' } = context;
  const owner = Number(supplier?.companyId ?? supplier?.company_id);
  const profileOwner = Number(companyRequisites?.companyId ?? companyRequisites?.company_id);
  if (owner > 0 && profileOwner !== owner) {
    return '<p role="alert">Проверьте реквизиты выбранной компании перед печатью М-2.</p>';
  }
  const orgName = companyTitle(companyRequisites, companyName);
  const okpo = String(companyRequisites.okpo ?? '').trim();
  const accountant = companyRequisites.chiefAccountant ?? companyRequisites.accountantName;
  const num = String(Date.now()).slice(-6);
  const today = new Date().toISOString().split('T')[0];
  const validUntil = new Date(Date.now() + 15 * 24 * 3600 * 1000).toISOString().split('T')[0];
  let html = '<style>.m2-tbl{border-collapse:collapse;width:100%;font-size:11px;margin:8px 0}.m2-tbl th,.m2-tbl td{border:1px solid #333;padding:5px 6px}.m2-tbl th{background:#f3f4f6}</style>';
  html += '<h3 style="text-align:center;margin:6px 0">Типовая межотраслевая форма № М-2</h3>';
  html += '<p style="text-align:right">ОКУД 0315001 · ОКПО ' + (/^[0-9]{8}(?:[0-9]{2})?$/.test(okpo) ? okpo : '__________') + '</p>';
  html += `<h2 style="text-align:center;margin:0 0 6px">ДОВЕРЕННОСТЬ № ${num}</h2>`;
  html += '<p style="text-align:center;font-size:11px;color:#444">Утверждена Постановлением Госкомстата России от 30.10.1997 № 71а</p>';
  html += `<p style="font-size:12px"><b>Дата выдачи:</b> ${formatPrescriptionDate(today)}</p>`;
  html += `<p style="font-size:12px"><b>Действительна по:</b> ${formatPrescriptionDate(validUntil)} (срок 15 дней)</p>`;
  html += `<p style="font-size:12px"><b>Доверитель (организация):</b> ${docEsc(orgName)}</p>`;
  if (companyRequisites.inn) html += `<p style="font-size:12px"><b>ИНН:</b> ${docEsc(companyRequisites.inn)}${companyRequisites.kpp ? ` · КПП: ${docEsc(companyRequisites.kpp)}` : ''}</p>`;
  html += `<p style="font-size:12px"><b>Поставщик:</b> ${docEsc((typeof supplier === 'string' ? supplier : supplier?.name) || '____________')}${supplier && supplier.inn ? ` · ИНН: ${docEsc(supplier.inn)}` : ''}</p>`;
  if (projectName) html += `<p style="font-size:12px"><b>Объект назначения:</b> ${docEsc(projectName)}</p>`;
  html += `<p style="font-size:12px;margin:10px 0">Уполномачивает гражданина <b>${docEsc(recipientName || '____________')}</b>${recipientPassport ? `, паспорт: ${docEsc(recipientPassport)}` : ''} получить от поставщика следующие материальные ценности:</p>`;
  html += '<div style="max-width:100%;overflow-x:auto"><table class="m2-tbl" style="width:100%;min-width:450px;overflow-wrap:anywhere;border-collapse:collapse;font-size:12px"><tr><th>№</th><th>Наименование</th><th>Ед.изм.</th><th>Кол-во (цифрами)</th><th>Кол-во (прописью)</th></tr>';
  items.forEach((item, index) => {
    html += `<tr><td>${index + 1}</td><td>${docEsc(item.name || '')}</td><td>${docEsc(item.unit || '')}</td><td>${docEsc(item.quantity ?? '')}</td><td>${docEsc(item.qtyText || '')}</td></tr>`;
  });
  if (items.length === 0) html += '<tr><td>1</td><td colspan="4" style="color:#888">(укажите материалы)</td></tr>';
  html += '</table></div>';
  html += '<p style="font-size:12px;margin:16px 0">Доверенность недействительна без предъявления документа, удостоверяющего личность.</p>';
  html += '<div style="margin-top:30px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:20px;overflow-wrap:anywhere">';
  html += `<div><div style="font-size:11px;font-weight:600;margin-bottom:30px">Руководитель:</div><div style="border-bottom:1px solid #333;min-height:18px">${docEsc(companyRequisites.directorName || '')}</div><div style="font-size:9px;color:#555;margin-top:2px">(подпись, ФИО)</div></div>`;
  html += `<div><div style="font-size:11px;font-weight:600;margin-bottom:30px">Главный бухгалтер:</div><div style="border-bottom:1px solid #333;min-height:18px">${docEsc(accountant || '')}</div><div style="font-size:9px;color:#555;margin-top:2px">(подпись, ФИО)</div></div>`;
  html += '</div>';
  html += '<p style="margin-top:20px;font-size:10px;text-align:center">М.П.</p>';
  html += '<p style="margin-top:16px;font-size:11px;text-align:center;color:#555"><b>Подпись получателя</b>, удостоверяющая образец подписи: ___________________________</p>';
  return '<section style="overflow-wrap:anywhere">' + html + '</section>';
};

export const buildAOSKDocContent = (projectOrName, context = {}) => {
  const { companyRequisites = {}, companyName = '', projects = [], hiddenActs = [] } = context;
  const project = resolveQualityJournalProject(projectOrName, projects);
  const orgName = executiveOrganization(project, companyRequisites, companyName);
  if (orgName === null) return executiveScopeWarning;
  const acts = selectRegulatoryRecords(hiddenActs, project).filter(act => act.status !== 'Аннулирован');
  const val = value => docEsc(String(value ?? '').trim() || '________________');
  let html = '<style>.aosk-title{text-align:center;font-weight:700;font-size:14px;margin:12px 0}.aosk-item{margin:8px 0;font-size:12px;line-height:1.55;overflow-wrap:anywhere}.aosk-tbl{border-collapse:collapse;width:100%;font-size:11px;margin:8px 0}.aosk-tbl th,.aosk-tbl td{border:1px solid #333;padding:4px 6px;overflow-wrap:anywhere}.aosk-sig{break-inside:avoid;margin:12px 0;font-size:11px}</style>';
  html += '<div class="aosk-title">АКТ ОСВИДЕТЕЛЬСТВОВАНИЯ ОТВЕТСТВЕННЫХ КОНСТРУКЦИЙ № ______</div>';
  html += executiveDraftNote + '<p>Рабочий шаблон по приложению № 4 к приказу Минстроя России № 344/пр.</p>';
  html += '<div class="aosk-item"><b>Объект:</b> ' + val(project.name) + '<br>Адрес: ' + val(project.address || project.city) + '<br><b>Застройщик / технический заказчик:</b> ' + val(project.client) + '<br><b>Лицо, осуществляющее строительство:</b> ' + val(orgName) + (companyRequisites.inn ? ' · ИНН ' + docEsc(companyRequisites.inn) : '') + '<br><b>Лицо, подготовившее проектную документацию:</b> ________________</div>';
  html += '<div class="aosk-item"><b>Место и дата акта:</b> __________________</div>';
  html += '<div class="aosk-item"><b>1. Ответственные конструкции, предъявляемые к освидетельствованию:</b> __________________</div>';
  html += '<div class="aosk-item"><b>2. Проектная и рабочая документация:</b> __________________</div>';
  html += '<div class="aosk-item"><b>3. Реквизиты актов освидетельствования скрытых работ:</b> __________________<br>Ниже перечень записей АОСР по выбранному объекту для ручного отбора. Перечень не подтверждает связь с конкретной конструкцией или наличие подписанного оригинала.</div>';
  html += '<table class="aosk-tbl"><tr><th>№ АОСР</th><th>Работа из записи</th><th>Объём</th><th>Дата работ</th><th>Статус записи</th></tr>';
  acts.forEach(act => {
    html += '<tr><td>' + val(act.actNumber) + '</td><td>' + val(act.workName) + '</td><td>' + docEsc(act.quantity ?? '') + ' ' + docEsc(act.unit || '') + '</td><td>' + docEsc(act.workDate || '') + '</td><td>' + docEsc(act.status || '') + '</td></tr>';
  });
  if (!acts.length) html += '<tr><td colspan="5">Нет загруженных записей с подтверждённой принадлежностью объекту.</td></tr>';
  html += '</table>';
  [
    '4. Применённые материалы и документы о качестве',
    '5. Исполнительные геодезические схемы и другие документы о соответствии',
    '6. Результаты испытаний конструкций',
    '7. Даты начала и окончания работ',
    '8. Соответствие конструкций установленным требованиям',
    '9. Последующие работы, разрешаемые участниками',
    'Дополнительные сведения',
    'Приложения',
    'Количество экземпляров',
  ].forEach(label => { html += '<div class="aosk-item"><b>' + label + ':</b> __________________</div>'; });
  [
    'Представитель застройщика / технического заказчика',
    'Представитель лица, осуществляющего строительство',
    'Представитель строительного контроля застройщика / техзаказчика',
    'Представитель строительного контроля лица, осуществляющего строительство',
    'Представитель лица, подготовившего проектную документацию (при участии)',
    'Представитель лица, выполнившего работы',
  ].forEach(label => { html += '<div class="aosk-sig"><b>' + label + '</b><br>Должность, ФИО, полномочия, НРС (где применимо): __________________<br>Подпись: __________________</div>'; });
  return html + '<p style="font-size:10px">Подписанный оригинал хранится отдельно в архиве выбранной компании («Настройки → Документы»).</p>';
};

export const buildKS11DocContent = (project = {}, context = {}) => {
  let html=acceptanceHeader(project,context,'КС-11','0322003','АКТ ПРИЁМКИ ЗАКОНЧЕННОГО СТРОИТЕЛЬСТВОМ ОБЪЕКТА');
  if (html===null) return executiveScopeWarning;
  const acts=selectRegulatoryRecords(context.hiddenActs,project).filter(act=>act.status!=='Аннулирован' && act.status!=='Аннулирована');
  const signed=acts.filter(act=>act.status==='Подписан').length;
  html += '<h3>Справочно по карточке объекта</h3>';
  if (project.budget != null && String(project.budget).trim() && Number.isFinite(Number(project.budget)))
    html += '<p>Бюджет объекта (не стоимость приёмки): '+formatRub(project.budget)+'</p>';
  html += '<p>Плановые сроки из карточки: '+draftText(project.startDate)+' — '+draftText(project.deadline)+'</p>';
  html += '<p>Загруженные АОСР со статусом «Подписан» / всего: '+signed+' / '+acts.length+' (не подтверждает полноту комплекта)</p>';
  html += '<h3>Заполнение по договору и документам приёмки</h3>';
  html += '<p>Договор, проектная документация, разрешения (при применимости): __________________</p>';
  html += '<p>Фактические сроки начала и окончания работ: __________________</p>';
  html += '<p>Характеристики и фактические показатели объекта, оборудование, испытания и приложения: __________________</p>';
  html += '<p>Стоимость работ по документам приёмки: __________________</p>';
  html += '<p><b>Результат приёмки, замечания сторон:</b> __________________</p>';
  html += '<p>Заказчик — должность, ФИО, полномочия, подпись: __________________</p>';
  html += '<p>Подрядчик — должность, ФИО, полномочия, подпись: __________________</p>';
  return html + '<p>Не подтверждает готовность объекта к эксплуатации; заполните и подпишите по фактическим документам.</p>';
};

export const buildSpecJournalDocContent = (projectName, kind, context = {}) => {
  const { companyRequisites = {}, companyName = '', workJournal = [] } = context;
  const orgName = companyTitle(companyRequisites, companyName);
  const keywordsByKind = {
    welding: ['свар', 'наплавка', 'шов', 'электрод'],
    concrete: ['бетон', 'стяжк', 'залив', 'раствор', 'цемент'],
    assembly: ['монтаж', 'сборн', 'установк', 'панел', 'плит', 'блок'],
    anticorrosion: ['антикорр', 'покрас', 'грунт', 'окрашивание', 'лак'],
    insulation: ['изоляц', 'утепл', 'гидро', 'пароизол', 'шумоизол'],
    piling: ['свай', 'забивк', 'буронабивн', 'шпунт'],
  };
  const titles = { welding: 'СВАРОЧНЫХ', concrete: 'БЕТОННЫХ', assembly: 'МОНТАЖА СБОРНЫХ ж/б КОНСТРУКЦИЙ', anticorrosion: 'АНТИКОРРОЗИОННОЙ ЗАЩИТЫ', insulation: 'ИЗОЛЯЦИОННЫХ', piling: 'СВАЙНЫХ' };
  const norms = { welding: 'РД-03-606-03', concrete: 'ГОСТ 31108-2020 / СП 70.13330', assembly: 'СП 70.13330', anticorrosion: 'СНиП 3.04.03-85', insulation: 'СП 71.13330', piling: 'СП 24.13330' };
  const keywords = keywordsByKind[kind] || [];
  const filtered = workJournal.filter((work) => work.project === projectName && keywords.some((keyword) => String(work.description || '').toLowerCase().includes(keyword)));
  let html = '<style>.sp-tbl{border-collapse:collapse;width:100%;font-size:11px;margin:8px 0}.sp-tbl th,.sp-tbl td{border:1px solid #333;padding:5px 6px}.sp-tbl th{background:#f3f4f6}</style>';
  html += `<h2 style="text-align:center;margin:6px 0">ЖУРНАЛ ${titles[kind]} РАБОТ</h2>`;
  html += `<p style="text-align:center;font-size:11px;color:#444">по ${norms[kind]}</p>`;
  html += `<p style="font-size:12px"><b>Объект:</b> ${projectName} · <b>Подрядчик:</b> ${orgName}</p>`;
  if (filtered.length === 0) {
    html += `<p style="text-align:center;color:#888;font-size:11px;padding:20px">Записей по ${String(titles[kind] || '').toLowerCase()} работам в журнале не найдено. Используются ключевые слова: ${keywords.join(', ')}</p>`;
  } else {
    html += '<table class="sp-tbl"><tr><th>№</th><th>Дата</th><th>Описание работы</th><th>Ед.</th><th>Кол-во</th><th>Исполнитель</th><th>ИТР</th><th>Нормативы</th><th>Качество</th></tr>';
    filtered.forEach((work, index) => {
      html += `<tr><td>${index + 1}</td><td>${work.date || ''}</td><td>${work.description || ''}${work.hiddenWork ? ' 🔒' : ''}</td><td>${work.unit || ''}</td><td>${work.quantity || 0}</td><td>${work.masterName || ''}</td><td>${work.responsibleItr || '—'}</td><td>${work.normatives || '—'}</td><td>${work.qualityStatus || work.status || ''}</td></tr>`;
    });
    html += '</table>';
  }
  html += '<div style="margin-top:24px;display:grid;grid-template-columns:1fr 1fr;gap:20px">';
  html += '<div><div style="font-size:11px;font-weight:600;margin-bottom:30px">Производитель работ:</div><div style="border-bottom:1px solid #333;min-height:18px"></div></div>';
  html += '<div><div style="font-size:11px;font-weight:600;margin-bottom:30px">Технадзор:</div><div style="border-bottom:1px solid #333;min-height:18px"></div></div>';
  html += '</div>';
  html += `<p style="margin-top:16px;font-size:10px;color:#666;text-align:center">Журнал формируется автоматически из общего журнала работ по ключевым словам. По ${norms[kind]} допустимо ведение отдельного спецжурнала.</p>`;
  return html;
};

export const buildSupplementaryAgreementDocContent = (unexpectedWork = {}, project = {}, context = {}) => {
  const { companyRequisites = {}, companyName = '' } = context;
  const orgName = docEsc(companyTitle(companyRequisites, companyName));
  const customer = docEsc(project.client || project.customerName || '____________');
  if ((unexpectedWork.agreementNumber || String(unexpectedWork.status || '').startsWith('Утверждено')) &&
      (!(Number(unexpectedWork.price)>0) || !Number.isFinite(Number(unexpectedWork.price)) ||
       !Number.isFinite(Number(unexpectedWork.total)) || !Number(unexpectedWork.total))) {
    return '<p>Соглашение не сформировано. Укажите цену и проверьте сумму допработы.</p>';
  }
  const number = docEsc(unexpectedWork.agreementNumber || '____');
  const isReduction = unexpectedWork.changeType === 'Исключение объёма';
  const total = formatMoney(Math.abs(Number(unexpectedWork.total || 0)));
  let html = `<h2 style="text-align:center;margin:6px 0">ДОПОЛНИТЕЛЬНОЕ СОГЛАШЕНИЕ № ${number}</h2>`;
  html += `<p style="text-align:center;font-size:11px;color:#444">к договору подряда на объект «${docEsc(project.name || '____________')}»</p>`;
  html += `<div style="display:flex;justify-content:space-between;font-size:11px;margin:14px 0"><span>г. ${docEsc(project.city || '____________')}</span><span>${docEsc(formatPrescriptionDate(unexpectedWork.approvedAt))}</span></div>`;
  html += `<p style="font-size:12px;line-height:1.6">${customer}, именуемый в дальнейшем <b>«Заказчик»</b>, в лице руководителя, с одной стороны, и ${orgName}, именуемый <b>«Подрядчик»</b>, в лице ${docEsc(companyRequisites.directorName || 'руководителя')}, с другой стороны, заключили настоящее дополнительное соглашение о нижеследующем:</p>`;
  html += '<h3 style="font-size:13px;margin-top:14px">1. Предмет соглашения</h3>';
  html += `<p style="font-size:12px">Стороны согласовали изменение к смете: <b>${docEsc(unexpectedWork.changeType || 'Работа вне сметы')}</b>${unexpectedWork.reason ? ` Причина: ${docEsc(unexpectedWork.reason)}.` : ''}</p>`;
  html += '<table style="border-collapse:collapse;width:100%;font-size:11px;margin:8px 0"><tr style="background:#f3f4f6"><th style="border:1px solid #333;padding:5px 6px">Наименование работ</th><th style="border:1px solid #333;padding:5px 6px">Ед.</th><th style="border:1px solid #333;padding:5px 6px">Кол-во</th><th style="border:1px solid #333;padding:5px 6px">Цена</th><th style="border:1px solid #333;padding:5px 6px">Сумма</th></tr>';
  html += `<tr><td style="border:1px solid #333;padding:5px 6px">${docEsc(unexpectedWork.description || '')}</td><td style="border:1px solid #333;padding:5px 6px">${docEsc(unexpectedWork.unit || '')}</td><td style="border:1px solid #333;padding:5px 6px">${docEsc(unexpectedWork.deltaQuantity || unexpectedWork.quantity || 0)}</td><td style="border:1px solid #333;padding:5px 6px">${formatMoney(unexpectedWork.price)}</td><td style="border:1px solid #333;padding:5px 6px">${isReduction ? '- ' : ''}${total}</td></tr></table>`;
  html += '<h3 style="font-size:13px;margin-top:14px">2. Стоимость и порядок оплаты</h3>';
  html += isReduction
    ? `<p style="font-size:12px">Стоимость работ по договорной смете уменьшается на <b>${total} ₽</b>. Уменьшенный объём не подлежит включению в акты КС как выполненная работа.</p>`
    : `<p style="font-size:12px">Общая стоимость дополнительных работ по настоящему соглашению составляет <b>${total} ₽</b>. Оплата производится Заказчиком после фактического выполнения работ и подписания акта приёмки.</p>`;
  html += '<h3 style="font-size:13px;margin-top:14px">3. Сроки выполнения</h3>';
  html += '<p style="font-size:12px">Подрядчик обязуется выполнить работы в течение 30 (тридцати) дней с даты подписания настоящего соглашения.</p>';
  html += '<h3 style="font-size:13px;margin-top:14px">4. Прочие условия</h3>';
  html += '<p style="font-size:12px">В остальном применяются условия основного договора подряда. Соглашение составлено в 2 экземплярах — по одному для каждой стороны.</p>';
  html += '<div style="margin-top:30px;display:grid;grid-template-columns:1fr 1fr;gap:30px">';
  html += `<div><div style="font-size:11px;font-weight:600;margin-bottom:30px">ЗАКАЗЧИК:</div><div style="border-bottom:1px solid #333;min-height:18px">${customer}</div><div style="font-size:9px;color:#555;margin-top:2px">(должность, ФИО, подпись)</div></div>`;
  html += `<div><div style="font-size:11px;font-weight:600;margin-bottom:30px">ПОДРЯДЧИК:</div><div style="border-bottom:1px solid #333;min-height:18px">${docEsc(companyRequisites.directorName) || orgName}</div><div style="font-size:9px;color:#555;margin-top:2px">(должность, ФИО, подпись)</div></div>`;
  html += '</div>';
  return html;
};

// A matching name is a reason to warn, never proof of project ownership.
const unlinkedActCount = (project, acts) => {
  const companyId = qualityJournalOwnerId(project, 'companyId', 'company_id');
  const name = String(project.name || '').trim();
  if (!companyId || !name || !qualityJournalOwnerId(project, 'id')) return 0;
  return (acts || []).filter(act =>
    qualityJournalOwnerId(act, 'companyId', 'company_id') === companyId
    && act.projectId == null && act.project_id == null
    && String(act.projectName ?? act.project_name ?? '').trim() === name
    && !['Аннулирован', 'Аннулирована'].includes(act.status)
  ).length;
};

export const buildExecPackageDocContent = (project = {}, context = {}) => {
  const {
    hiddenActs = [],
    materialInspections = [],
    cableJournal = [],
    tbJournal = [],
    prescriptionsList = [],
  } = context;
  const organization = executiveOrganization(project, context.companyRequisites, context.companyName);
  if (organization === null) return executiveScopeWarning;
  const acts = selectRegulatoryRecords(hiddenActs, project).filter(act => act.status !== 'Аннулирован');
  const inspections = selectQualityJournalRows(materialInspections, project);
  const cables = selectQualityJournalRows(cableJournal, project);
  const tb = selectRegulatoryRecords(tbJournal, project);
  const prescriptions = selectRegulatoryRecords(prescriptionsList, project);
  const attachmentRows = [];
  acts.forEach(act => {
    [
      ['Фото', act.photos],
      ['Сертификаты', act.certificates],
      ['Вложения', act.attachments || act.files],
    ].forEach(([kind, value]) => {
      const values = Array.isArray(value) ? value : String(value || '').split(',').map(item => item.trim()).filter(Boolean);
      values.forEach(item => {
        const name = typeof item === 'object'
          ? (item.name || item.originalName || item.filename || item.title || item.url || '')
          : item;
        if (String(name).trim()) attachmentRows.push({
          kind,
          act: act.actNumber || act.id || '—',
          name: String(name).trim(),
        });
      });
    });
  });
  const val = value => docEsc(String(value ?? '').trim() || '—');
  const section = (title, body) => '<section class="exec-package-section"><h2>' + title + '</h2>' + body + '</section>';
  let html = '<style>'
    + '@media print{.exec-package-section{break-before:page}.exec-package-title{break-before:auto}}'
    + '.exec-package-title{text-align:center;font-size:18px;margin:12px 0 8px}'
    + '.exec-package-sub{text-align:center;font-size:11px;color:#444;margin:0 0 16px}'
    + '.exec-package-table{border-collapse:collapse;width:100%;font-size:11px;margin:8px 0}'
    + '.exec-package-table th,.exec-package-table td{border:1px solid #333;padding:5px 6px;vertical-align:top;overflow-wrap:anywhere}'
    + '.exec-package-table th{background:#f3f4f6}'
    + '</style>';
  html += '<div class="exec-package-title">ЕДИНЫЙ ПАКЕТ ИСПОЛНИТЕЛЬНОЙ ДОКУМЕНТАЦИИ</div>';
  html += '<p class="exec-package-sub">Рабочая печатная выгрузка для проверки состава и подготовки подписанного комплекта</p>';
  html += '<p><b>Организация:</b> ' + val(organization) + '</p>';
  html += '<p><b>Объект:</b> ' + val(project.name) + ' · <b>Адрес:</b> ' + val(project.address || project.city) + '</p>';
  html += '<p><b>Заказчик / технический заказчик:</b> ' + val(project.client) + '</p>';
  html += '<p><b>Дата формирования:</b> ' + val(context.generatedAt || new Date().toISOString().slice(0, 10)) + '</p>';
  html += '<p style="font-size:11px;color:#666">Пакет объединяет сформированные разделы и реестр загруженных вложений. Подписанные оригиналы и электронные подписи не создаются этой выгрузкой.</p>';
  const omitted = unlinkedActCount(project, hiddenActs);
  if (omitted) {
    html += '<p role="alert"><b>Не включены АОСР без привязки к объекту (' + omitted
      + ').</b> В этих актах совпадает только название объекта. Проверьте привязку перед подписанием.</p>';
  }

  html += section('Реестр состава ИД', '<table class="exec-package-table"><tr><th>№</th><th>Документ</th><th>Кол-во</th><th>Норматив / примечание</th></tr>');
  const items = [
    ['Общий журнал работ', 'проверить', 'Приказ Минстроя России № 1026/пр'],
    ['Акты освидетельствования скрытых работ (АОСР)', `${acts.length} (${acts.filter(act => act.status === 'Подписан').length} подписан)`, 'Реестр ниже'],
    ['Акты освидетельствования ответственных конструкций (АОСК)', '1 форма', 'Приказ Минстроя России № 344/пр'],
    ['Журнал входного контроля материалов', inspections.length, 'СП 48.13330.2019'],
    ['Журнал кабельной продукции', cables.length, 'СП 76.13330'],
    ['Журнал инструктажей ТБ', tb.length, 'ПП РФ от 24.12.2021 № 2464'],
    ['Исполнительная геодезическая документация (ИГД)', '1 форма', 'СП 126.13330'],
    ['Сертификаты и паспорта на материалы', 'см. реестр вложений', 'Проверить оригиналы'],
    ['Предписания и ответы на них', prescriptions.length, 'МДС 12-46.2008'],
  ];
  items.forEach((item, index) => {
    html += '<tr><td>' + (index + 1) + '</td><td>' + val(item[0]) + '</td><td>' + val(item[1]) + '</td><td>' + val(item[2]) + '</td></tr>';
  });
  html += '</table><p style="font-size:11px;color:#666">Проверьте фактический состав, применимость форм, полномочия, подписи и оригиналы документов.</p></section>';

  let actTable = '<table class="exec-package-table"><tr><th>№ АОСР</th><th>Работа</th><th>Дата</th><th>Статус</th><th>Вложений</th></tr>';
  acts.forEach(act => {
    const count = attachmentRows.filter(row => String(row.act) === String(act.actNumber || act.id || '—')).length;
    actTable += '<tr><td>' + val(act.actNumber || act.id) + '</td><td>' + val(act.workName) + '</td><td>' + val(act.workDate || act.actDate) + '</td><td>' + val(act.status) + '</td><td>' + count + '</td></tr>';
  });
  if (!acts.length) actTable += '<tr><td colspan="5">Нет загруженных записей с подтверждённой принадлежностью объекту.</td></tr>';
  html += section('Реестр АОСР', actTable + '</table><p style="font-size:11px;color:#666">Реестр не заменяет подписанные оригиналы актов; их следует хранить в архиве выбранной компании.</p>');

  html += section('АОСК', buildAOSKDocContent(project, context));
  html += section('ИГД', buildIGDDocContent(project.name, context));

  let attachmentTable = '<table class="exec-package-table"><tr><th>№</th><th>Раздел</th><th>Акт</th><th>Имя вложения</th></tr>';
  attachmentRows.forEach((row, index) => {
    attachmentTable += '<tr><td>' + (index + 1) + '</td><td>' + val(row.kind) + '</td><td>' + val(row.act) + '</td><td>' + val(row.name) + '</td></tr>';
  });
  if (!attachmentRows.length) attachmentTable += '<tr><td colspan="4">Вложения в карточках АОСР не зарегистрированы.</td></tr>';
  html += section('Реестр вложений', attachmentTable + '</table><p style="font-size:11px;color:#666">Файлы и подписанные оригиналы не встраиваются автоматически; сохраните их в архиве документа и проверьте соответствие реестру.</p>');
  return html;
};

export { buildVATBookDocContent } from './vatBook';

export const buildSupervisorMonthlyReportDocContent = (projectOrName, periodFrom, periodTo, context = {}) => {
  const {
    companyRequisites = {},
    companyName = '',
    projects = [],
    hiddenActs = [],
    supervisorActs = [],
    prescriptionsList = [],
    user = null,
  } = context;
  const req = companyRequisites || {};
  const orgName = companyTitle(req,companyName);
  const project = resolveQualityJournalProject(projectOrName, projects);
  const projectName = project.name;
  const inRange = (date) => !date ? false : (!periodFrom || date >= periodFrom) && (!periodTo || date <= periodTo);
  const acts = hiddenActs.filter((act) => act.projectName === projectName && inRange(act.workDate));
  const supActs = selectRegulatoryRecords(supervisorActs, project).filter(act => inRange(act.date));
  const prescriptions = prescriptionsList.filter((prescription) => (
    prescription.projectName === projectName && prescription.issuedByRole === 'Технадзор' && inRange(prescription.deadline)
  ));
  let html = '<h2 style="text-align:center;margin:8px 0">МЕСЯЧНЫЙ ОТЧЁТ ТЕХНАДЗОРА</h2>';
  html += '<p style="text-align:center;font-size:12px;color:#444">Объект: <b>' + projectName + '</b> · Период: ' + (periodFrom || '__.__.____') + ' — ' + (periodTo || '__.__.____') + '</p>';
  html += '<p style="font-size:11px"><b>Заказчик:</b> ' + (project.client || '____________') + ' · <b>Подрядчик:</b> ' + orgName + '</p>';
  html += '<h3 style="margin-top:18px">1. Освидетельствование скрытых работ (' + acts.length + ')</h3>';
  if (acts.length === 0) {
    html += '<p style="font-size:11px;color:#888">За период скрытых работ не предъявлялось</p>';
  } else {
    html += '<table style="border-collapse:collapse;width:100%;font-size:11px"><tr style="background:#f3f4f6"><th style="border:1px solid #333;padding:4px">№ акта</th><th style="border:1px solid #333;padding:4px">Работа</th><th style="border:1px solid #333;padding:4px">Дата</th><th style="border:1px solid #333;padding:4px">Подпись технадзора</th></tr>';
    acts.forEach((act) => {
      html += '<tr><td style="border:1px solid #333;padding:4px">' + act.actNumber + '</td><td style="border:1px solid #333;padding:4px">' + act.workName + '</td><td style="border:1px solid #333;padding:4px">' + (act.workDate || '') + '</td><td style="border:1px solid #333;padding:4px">' + (act.signedSupervisor ? '✅ ' + act.signedSupervisor : '⏳') + '</td></tr>';
    });
    html += '</table>';
  }
  html += '<h3 style="margin-top:18px">2. Акты осмотра (' + supActs.length + ')</h3>';
  if (supActs.length === 0) {
    html += '<p style="font-size:11px;color:#888">За период не составлялись</p>';
  } else {
    supActs.forEach((act) => {
      html += '<div style="border:1px solid #ddd;padding:10px;margin:6px 0;font-size:11px;border-radius:4px"><b>' + act.actNumber + ' · ' + act.actType + '</b> (' + act.date + ')<br/>' + (act.description || '') + (act.findings ? '<br/><b>Обнаружено:</b> ' + act.findings : '') + (act.recommendations ? '<br/><b>Рекомендации:</b> ' + act.recommendations : '') + '</div>';
    });
  }
  html += '<h3 style="margin-top:18px">3. Предписания технадзора со сроком исполнения за период (' + prescriptions.length + ')</h3>';
  if (prescriptions.length === 0) {
    html += '<p style="font-size:11px;color:#888">Предписаний не выдавалось</p>';
  } else {
    prescriptions.forEach((prescription) => {
      html += '<div style="border-left:3px solid ' + (prescription.status === 'Закрыто' ? '#10b981' : '#f59e0b') + ';padding:8px 10px;margin:6px 0;font-size:11px"><b>' + (prescription.violation || prescription.description || '(пусто)') + '</b><br/>Статус: ' + (prescription.status || '') + (prescription.deadline ? ' · до ' + prescription.deadline : '') + '</div>';
    });
  }
  html += '<div style="margin-top:30px;display:grid;grid-template-columns:1fr;gap:30px"><div><div style="font-size:11px;font-weight:600;margin-bottom:30px">Технадзор:</div><div style="border-bottom:1px solid #333;min-height:18px">' + (user ? user.name : '') + '</div><div style="font-size:9px;color:#555;margin-top:2px">(должность, ФИО, подпись)</div></div></div>';
  return html;
};

export const buildInventoryDocContent = (inventory = {}, items = [], context = {}) => {
  const { companyRequisites = {}, companyName = '' } = context;
  const totalShortage = items.filter((item) => item.difference < 0).reduce((sum, item) => sum + Math.abs(item.difference) * item.price, 0);
  const totalSurplus = items.filter((item) => item.difference > 0).reduce((sum, item) => sum + item.difference * item.price, 0);
  let html = `<h2 style="text-align:center">АКТ ИНВЕНТАРИЗАЦИИ № ${inventory.id}</h2>`;
  html += `<p style="text-align:center">${companyTitle(companyRequisites, companyName)}</p>`;
  html += `<table><tr><th>Объект</th><td>${inventory.project}</td></tr><tr><th>Дата</th><td>${inventory.date}</td></tr><tr><th>Провёл</th><td>${inventory.created_by || inventory.createdBy || ''}</td></tr></table>`;
  html += '<table><tr><th>N</th><th>Наименование</th><th>Ед.</th><th>По учёту</th><th>Факт</th><th>Разница</th><th>Цена</th><th>Сумма</th></tr>';
  items.forEach((item, index) => {
    const sum = Math.abs(item.difference || 0) * Number(item.price || 0);
    html += `<tr><td>${index + 1}</td><td>${item.materialName}</td><td>${item.unit}</td><td>${item.expected}</td><td>${item.actual}</td><td style="color:${item.difference < 0 ? 'red' : item.difference > 0 ? 'green' : 'black'}">${item.difference > 0 ? '+' : ''}${item.difference}</td><td>${Number(item.price || 0).toLocaleString()}</td><td>${item.difference !== 0 ? sum.toLocaleString() : '0'}</td></tr>`;
  });
  html += `</table><p><b>Итого недостача: ${totalShortage.toLocaleString()} руб.</b></p><p><b>Итого излишек: ${totalSurplus.toLocaleString()} руб.</b></p>`;
  html += `<div class="signatures"><div class="sig"><div class="sig-line">Директор<br/>${companyRequisites.directorName || ''}</div></div><div class="sig"><div class="sig-line">Прораб</div></div><div class="sig"><div class="sig-line">Кладовщик</div></div><div class="sig"><div class="sig-line">Мастер</div></div></div>`;
  return html;
};

export const buildPrescriptionDocContent = (prescription = {}, context = {}) => {
  const { companyRequisites = {}, companyName = '', project = {} } = context;
  const orgName = companyTitle(companyRequisites, companyName);
  let html = '<style>'
    + '.pr-meta{margin:6px 0;font-size:12px}'
    + '.pr-title{text-align:center;font-weight:700;font-size:15px;margin:18px 0 6px}'
    + '.pr-sub{text-align:center;font-size:13px;margin:0 0 18px;color:#444}'
    + '.pr-row{display:flex;justify-content:space-between;font-size:12px;margin:4px 0}'
    + '.pr-item{margin:10px 0;font-size:12px;line-height:1.5}'
    + '.pr-block{border:1px solid #333;padding:10px;margin:8px 0;font-size:12px;line-height:1.5;min-height:50px;border-radius:4px}'
    + '.pr-sigs{margin-top:30px;display:grid;grid-template-columns:1fr 1fr;gap:30px}'
    + '.pr-sig-label{font-weight:600;margin-bottom:30px;font-size:11px}'
    + '.pr-sig-line{border-bottom:1px solid #333;min-height:18px;font-size:12px;font-weight:600}'
    + '.pr-sig-sub{font-size:9px;color:#555;margin-top:2px}'
    + '</style>';
  html += `<div class="pr-meta"><b>${orgName}</b></div>`;
  html += `<div class="pr-title">ПРЕДПИСАНИЕ № ${prescription.number || prescription.id || '____'}</div>`;
  html += '<div class="pr-sub">об устранении выявленных нарушений на объекте строительства</div>';
  html += `<div class="pr-row"><span>${project.city || 'г. ____________'}</span><span>${formatPrescriptionDate(new Date().toISOString().slice(0, 10))}</span></div>`;
  html += `<div class="pr-item"><b>Объект:</b> ${prescription.projectName || '____________'}</div>`;
  html += `<div class="pr-item"><b>Заказчик:</b> ${project.client || '____________'}</div>`;
  html += `<div class="pr-item"><b>Кем выдано:</b> ${prescription.issuedBy || '____________'} (${prescription.issuedByRole || '____________'})</div>`;
  html += `<div class="pr-item"><b>Приоритет:</b> ${prescription.priority || '—'}</div>`;
  html += `<div class="pr-item"><b>Описание нарушения:</b><div class="pr-block">${((prescription.violation || prescription.description || '').replace(/\n/g, '<br/>') || '(не указано)')}</div></div>`;
  if (prescription.deadline) html += `<div class="pr-item"><b>Срок устранения:</b> ${formatPrescriptionDate(prescription.deadline)}</div>`;
  if (prescription.responsible) html += `<div class="pr-item"><b>Ответственный за устранение:</b> ${prescription.responsible}</div>`;
  html += `<div class="pr-item"><b>Статус:</b> ${prescription.status || 'Открыто'}</div>`;
  if (prescription.photoUrl) html += '<div class="pr-item"><b>Фотофиксация нарушения прилагается.</b></div>';
  html += '<div class="pr-sigs">';
  html += `<div><div class="pr-sig-label">Выдал предписание:</div><div class="pr-sig-line">${prescription.issuedBy || ''}</div><div class="pr-sig-sub">(должность, ФИО, подпись)</div></div>`;
  html += '<div><div class="pr-sig-label">Получил, обязуюсь устранить:</div><div class="pr-sig-line"></div><div class="pr-sig-sub">(должность, ФИО подрядчика, подпись)</div></div>';
  html += '</div>';
  html += '<p style="margin-top:30px;font-size:10px;color:#555;text-align:center">Форма соответствует методическим указаниям МДС 12-46.2008. Подлежит исполнению в указанный срок.</p>';
  return html;
};

export const buildTBContentDoc = (entry = {}, context = {}) => {
  const profile=confirmedDraftProfile(entry,context.companyRequisites);
  const otTypes=['Вводный инструктаж','Первичный инструктаж на рабочем месте','Повторный инструктаж','Внеплановый инструктаж','Целевой инструктаж'];
  const introductory=entry.type==='Вводный инструктаж';
  let html = `<h2 style="text-align:center">${docEsc(String(entry.type || '').toUpperCase())}</h2>`;
  html += '<p><b>Рабочая запись — проверка и подписи необходимы.</b> Не подтверждает допуск к работе.</p>';
  if(otTypes.includes(entry.type)) {
    html += '<p>Регистрация инструктажа по охране труда: ПП РФ от 24.12.2021 № 2464, пп. '+(introductory?'86, 88':'87, 88')+'. Форма регистрации утверждается работодателем.</p>';
    if(entry.type==='Целевой инструктаж') html += '<p>Для работ по наряду-допуску учитывается специальный порядок (п. 89).</p>';
  } else html += '<p>Уточните применимый отдельный порядок регистрации данного вида инструктажа.</p>';
  html += `<p>Организация: ${draftText(profile?.fullName || profile?.shortName)}</p>`;
  html += `<p>Объект: <b>${docEsc(entry.project)}</b> | Дата: <b>${draftText(entry.date)}</b></p>`;
  if(!profile) html += '<p>Реквизиты организации не подтверждены — заполните по выбранной компании.</p>';
  if (entry.program) html += `<p><b>Сохранённая программа инструктажа:</b></p><div style="white-space:pre-wrap">${docEsc(entry.program)}</div>`;
  if (!introductory) html += '<p>Наименование утверждённого локального акта (актов): __________________</p>';
  if (['Внеплановый инструктаж','Целевой инструктаж'].includes(entry.type)) html += '<p>Причина инструктажа: __________________</p>';
  html += entry.instructionText
    ? `<div style="white-space:pre-wrap">${docEsc(entry.instructionText)}</div>`
    : '<p>Текст проведённого инструктажа не сохранён. Не подставляется текущий шаблон.</p>';
  html += '<table><tr><th>№</th><th>ФИО</th><th>Дата рождения</th><th>Профессия / должность</th>'
    +(introductory?'<th>Подразделение</th>':'')
    +'<th>Состояние ознакомления</th><th>Подпись работника</th><th>Дата отметки</th></tr>';
  const registrationCells = '<td></td><td></td>'+(introductory?'<td></td>':'');
  (entry.participants || []).forEach((participant, index) => {
    html += `<tr><td>${index + 1}</td><td>${docEsc(participant)}</td>${registrationCells}<td>Без электронного подтверждения</td><td></td><td></td></tr>`;
  });
  (entry.attendance?.members||[]).forEach((m,i)=>{
    const signed = Boolean(m.confirmedAt);
    html += `<tr><td>${(entry.participants||[]).length+i+1}</td><td>${docEsc(m.name)}</td>${registrationCells}<td>${signed ? 'Ознакомлен' : 'Не ознакомлен'}</td><td></td><td>${docEsc(signed ? m.confirmedAt : '')}</td></tr>`;
  });
  html+='</table>';
  if (entry.attendance?.cancelledAt) html+='<p>Аннулировано · '+docEsc(entry.attendance.reason)+'</p>';
  if (entry.attendance?.repeatOn) html+='<p>Повторный инструктаж · '+docEsc(entry.attendance.repeatOn)+'</p>';
  html += `<p>Инструктаж провёл: ${draftText(entry.instructor)} · профессия / должность ____________ · подпись ____________</p>`;
  return html+'<p>Незаполненные реквизиты необходимо подтвердить ответственному лицу. Отметка ознакомления не преобразуется в собственноручную подпись.</p>';
};

export const buildPricelistDocContent = (pricelist = {}, items = [], context = {}) => {
  const { companyRequisites = {}, companyName = '' } = context;
  const categories = [...new Set(items.map((item) => item.category))];
  let html = `<h2 style="text-align:center">ПРАЙС-ЛИСТ</h2><p><b>${companyTitle(companyRequisites, companyName, '')}</b> | ${pricelist.name} | ${new Date().toLocaleDateString('ru-RU')}</p>`;
  categories.forEach((category) => {
    html += `<h3 style="color:#f97316;border-bottom:2px solid #f97316;padding-bottom:5px">${category || 'Общее'}</h3><table><tr><th>Наименование</th><th>Ед.</th><th>Цена (руб.)</th></tr>`;
    items.filter((item) => item.category === category).forEach((item) => {
      html += `<tr><td>${item.name}</td><td>${item.unit}</td><td>${(item.price * pricelist.coefficient).toLocaleString()}</td></tr>`;
    });
    html += '</table>';
  });
  return html;
};

export const buildPositionInstructionDocContent = (role, name, context = {}) => {
  const { companyRequisites = {}, companyName = '' } = context;
  const instruction = POSITION_INSTRUCTIONS[role] || '<h2>ДОЛЖНОСТНАЯ ИНСТРУКЦИЯ</h2>';
  return `${instruction}<p><b>Организация:</b> ${companyTitle(companyRequisites, companyName)}</p><div class="signatures"><div class="sig"><div class="sig-line">Директор<br/>${companyRequisites.directorName || ''}</div></div><div class="sig"><div class="sig-line">Ознакомлен<br/><b>${name}</b></div></div></div>`;
};

export const buildPassportDocContent = (project = {}, context = {}) => {
  const {
    companyRequisites = {},
    companyName = '',
    rooms = [],
    roomWindows = [],
    roomDoors = [],
    expByCategory = () => ({}),
    isFinanceRole = () => false,
    getRoomNetWall = () => 0,
    calcWindowArea = () => 0,
    calcDoorArea = () => 0,
    calcWindowReveals = () => 0,
    calcDoorReveals = () => 0,
  } = context;

  const projectRooms = rooms.filter((room) => room.project === project.name);
  const categoryTotals = expByCategory(project);
  const totalExpenses = Object.values(categoryTotals).reduce((sum, value) => sum + value, 0);
  let html = `<h2 style="text-align:center">ПАСПОРТ ОБЪЕКТА</h2><h3 style="text-align:center">${project.name}</h3>`;
  html += `<p>Организация: ${docEsc(companyTitle(companyRequisites, companyName))}</p>`;
  html += `<table><tr><th>Заказчик</th><td>${project.client}</td></tr>${isFinanceRole() ? `<tr><th>Бюджет</th><td>${project.budget.toLocaleString()} руб.</td></tr>` : ''}<tr><th>Статус</th><td>${project.status}</td></tr></table>`;
  html += '<h3>ПОМЕЩЕНИЯ:</h3><table><tr><th>Помещение</th><th>Пол м2</th><th>Стены м2</th><th>Чистые стены</th><th>Потолок м2</th><th>Тип потолка</th><th>Окна</th><th>Двери</th></tr>';
  projectRooms.forEach((room) => {
    const wins = roomWindows.filter((windowItem) => windowItem.room_id === room.id);
    const doors = roomDoors.filter((door) => door.room_id === room.id);
    const netWall = getRoomNetWall(room);
    const winInfo = wins.length > 0 ? `${wins.length}шт/${wins.reduce((sum, windowItem) => sum + calcWindowArea(windowItem), 0).toFixed(1)}м2` : '—';
    const doorInfo = doors.length > 0 ? `${doors.length}шт/${doors.reduce((sum, door) => sum + calcDoorArea(door), 0).toFixed(1)}м2` : '—';
    html += `<tr><td>${room.name}</td><td>${room.floorArea}</td><td>${room.wallArea}</td><td>${netWall}</td><td>${room.ceilingArea}</td><td>${room.ceiling_type || room.ceilingType || '—'}</td><td>${winInfo}</td><td>${doorInfo}</td></tr>`;
  });
  html += '</table>';
  if (projectRooms.length > 0) {
    html += '<h3>ОТКОСЫ:</h3><table><tr><th>Помещение</th><th>Откосы окон м2</th><th>Откосы дверей м2</th></tr>';
    projectRooms.forEach((room) => {
      const wins = roomWindows.filter((windowItem) => windowItem.room_id === room.id);
      const doors = roomDoors.filter((door) => door.room_id === room.id);
      const winReveals = wins.reduce((sum, windowItem) => sum + calcWindowReveals(windowItem), 0).toFixed(2);
      const doorReveals = doors.reduce((sum, door) => sum + calcDoorReveals(door), 0).toFixed(2);
      html += `<tr><td>${room.name}</td><td>${winReveals}</td><td>${doorReveals}</td></tr>`;
    });
    html += '</table>';
  }
  if (isFinanceRole()) {
    html += '<h3>ФИНАНСЫ:</h3><table>';
    EXPENSE_CATEGORIES.forEach((category) => {
      html += `<tr><td>${category.label}</td><td>${Number(categoryTotals[category.id] || 0).toLocaleString()} руб.</td></tr>`;
    });
    const budget = Number(project.budget || 0);
    html += `<tr><td><b>Итого:</b></td><td><b>${totalExpenses.toLocaleString()} руб.</b></td></tr>`;
    html += `<tr><td>Бюджет:</td><td>${budget.toLocaleString()} руб.</td></tr>`;
    html += `<tr><td><b>Остаток:</b></td><td><b>${(budget - totalExpenses).toLocaleString()} руб.</b></td></tr></table>`;
  }
  return html;
};
