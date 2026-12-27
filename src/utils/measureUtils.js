// Парсинг чисел с поддержкой запятой как разделителя (русская локаль): "0,027" -> 0.027
export const toNum = (v) => {
  if (v === null || v === undefined || v === '') return 0;
  const s = String(v).replace(',', '.').replace(/\s+/g, '');
  const n = Number(s);
  return isNaN(n) ? 0 : n;
};

export const unglueEstimateUnit = (unit) => {
  const compact = String(unit || '').toLowerCase().replace(/[²]/g, '2').replace(/[³]/g, '3').replace(/\s+/g, '').replace(/\./g, '');
  if (['1тгруза', '1тгрузов', '1тоннагруза', '1тоннагрузов'].includes(compact)) return 'т';
  const spaced = String(unit || '').toLowerCase().replace(/\u00a0/g, ' ').replace(/[.\s]+/g, ' ').trim();
  if (/^1\s*т\s+[а-яё]/.test(spaced) || /^1\s*тонн(?:а|ы|у)?\s+[а-яё]/.test(spaced)) return 'т';
  if (/^1(?:т(?:конструкц|оборудован|арматур|металл|груз|стал|издел|материал|бетон|раствор|щебн|песк|грунт|мусор|отход|сыпуч|трубопровод)|тонн(?:а|ы|у)?[а-яё]{3,})/.test(compact)) return 'т';
  if (/^(?:10|100|1000|10000)(?:м2|м3|маш-ч|чел-ч|шт|кг|т|л|м)[а-яё]/.test(compact)) return '';
  if (/^1[а-яё]{2,}$/.test(compact)) return 'шт';
  if (compact.length < 8) return '';
  const prefixes = [['м2', 'м2'], ['м3', 'м3'], ['шт', 'шт'], ['кг', 'кг'], ['м', 'м'], ['т', 'т'], ['л', 'л']];
  for (const [prefix, normalized] of prefixes) {
    const rest = compact.slice(prefix.length);
    if (compact.startsWith(prefix) && /[а-яёa-z]/i.test(rest)) return normalized;
  }
  return '';
};

export const normalizeUnit = (u) => {
  const unglued = unglueEstimateUnit(u);
  if (unglued) return unglued;
  const raw = (u || '').toLowerCase().trim().replace(/\u00a0/g, ' ').replace(/[²]/g, '2').replace(/[³]/g, '3');
  const single = raw.match(/^1\s*(шт\.?|м2|м3|кг|т|л|м)$/);
  if (single) return single[1].replace(/\.$/, '') === 'шт' ? 'шт' : single[1].replace(/\.$/, '');
  const x = raw.replace(/^\d{2,}\s*/, '').replace(/\s+/g, '');
  if (x.startsWith('м2') || x.startsWith('квм')) return 'м2';
  if (x.startsWith('м3') || x.startsWith('кубм')) return 'м3';
  if (x.startsWith('м.п') || x.startsWith('пог.м') || x.startsWith('погм') || x.startsWith('п.м') || x.startsWith('пм')) return 'м';
  if (x.startsWith('шт')) return 'шт';
  if (x.startsWith('кг')) return 'кг';
  if (x.startsWith('тонн') || x.startsWith('тонна') || x.startsWith('тонны')) return 'т';
  if (['кг', 'kg', 'килограмм', 'килограмма', 'килограммов'].includes(x)) return 'кг';
  if (['м', 'м.п', 'пог.м', 'погм', 'п.м', 'пм', 'метр', 'метра', 'метров'].includes(x)) return 'м';
  if (['л', 'литр', 'литра', 'литров', 'l'].includes(x)) return 'л';
  const bag = x.replace(/\.+$/g, '');
  if (['мешок', 'мешка', 'мешков', 'мешки', 'меш'].includes(bag)) return 'мешок';
  if (['м3', 'м³', 'куб.м', 'кубм', 'куб'].includes(x)) return 'м3';
  if (['м2', 'м²', 'кв.м', 'квм'].includes(x)) return 'м2';
  if (['т', 'тонн', 'тонна', 'тонны'].includes(x)) return 'т';
  if (['шт', 'штук', 'штука', 'штуки', 'шт.'].includes(x)) return 'шт';
  if (['компл', 'комплект', 'комплекта', 'комплектов'].includes(x)) return 'компл';
  return x;
};

// Backward-compatible alias: many existing calculations still use the old name.
export const _normalizeUnit = normalizeUnit;

export const invoiceUnitSelectValue = (unit, units = []) => {
  const raw = String(unit || '').trim();
  if (!raw) return (units && units[0]) || 'шт';
  if ((units || []).includes(raw)) return raw;
  const normalized = normalizeUnit(raw);
  if ((units || []).includes(normalized)) return normalized;
  return raw;
};

// Нормализация ГЭСН-единиц: "100 м2" x 0.23 -> "м2" x 23, "1000 шт" x 0.5 -> "шт" x 500.
// В рабочей смете храним нормальный объем, исходник импорта - в rawUnit/rawQuantity.
export const measureScale = (unit) => {
  if (!unit) return { factor: 1, unit: unit || '' };
  const match = String(unit).trim().match(/^(\d{2,})\s*(.+)$/);
  if (!match) return { factor: 1, unit };
  const factor = parseInt(match[1], 10);
  if (factor < 10) return { factor: 1, unit };
  return { factor, unit: match[2].trim() };
};

// A stored quantity that is already at least one full scaled unit is a real
// volume (100 м2 means 100 square meters), not "100 groups of 100". Multiplying
// it again showed plan 10000 and saving the visible 100 divided the sum by 100.
export const quantityAlreadyInBaseUnit = (qty, unit) => {
  const { factor } = measureScale(unit);
  return factor > 1 && Math.abs(toNum(qty)) >= factor;
};

export const normalizeMeasure = (qty, unit) => {
  const scale = measureScale(unit);
  if (scale.factor <= 1) return { qty: toNum(qty), unit: unit || '', factor: 1 };
  if (quantityAlreadyInBaseUnit(qty, unit)) {
    return { qty: toNum(qty), unit: scale.unit, factor: 1 };
  }
  return { qty: toNum(qty) * scale.factor, unit: scale.unit, factor: scale.factor };
};

// Обратное преобразование: пользователь ввел 23 м2, а unit сметы "100 м2" - сохраняем 0.23.
export const denormalizeMeasure = (qty, unit, storedQty) => {
  if (storedQty !== undefined && quantityAlreadyInBaseUnit(storedQty, unit)) return toNum(qty);
  const { factor } = measureScale(unit);
  if (factor <= 1) return toNum(qty);
  return toNum(qty) / factor;
};

// Красивое форматирование "qty unit" с автонормализацией.
export const fmtMeasure = (qty, unit) => {
  const n = normalizeMeasure(qty, unit);
  const q = n.qty;
  const qStr = Math.abs(q - Math.round(q)) < 0.0000001
    ? String(Math.round(q))
    : q.toLocaleString('ru-RU', { maximumFractionDigits: 4 });
  return qStr + ' ' + (n.unit || '');
};
