import {
  _normalizeUnit,
  denormalizeMeasure,
  fmtMeasure,
  normalizeMeasure,
  invoiceUnitSelectValue,
  normalizeUnit,
  toNum,
  unglueEstimateUnit,
} from './measureUtils';

describe('measureUtils', () => {
  test('toNum parses Russian decimal comma and spaced thousands', () => {
    expect(toNum('0,027')).toBeCloseTo(0.027);
    expect(toNum('1 234,56')).toBeCloseTo(1234.56);
    expect(toNum('1\u00a0234,56')).toBeCloseTo(1234.56);
    expect(toNum(null)).toBe(0);
    expect(toNum(undefined)).toBe(0);
    expect(toNum('')).toBe(0);
    expect(toNum('не число')).toBe(0);
  });

  test('normalizeUnit collapses common estimate units', () => {
    expect(normalizeUnit('100 м2')).toBe('м2');
    expect(normalizeUnit('1 м2')).toBe('м2');
    expect(normalizeUnit('1м2')).toBe('м2');
    expect(normalizeUnit('1 т')).toBe('т');
    expect(normalizeUnit('1т')).toBe('т');
    expect(normalizeUnit('м²')).toBe('м2');
    expect(normalizeUnit('кв.м')).toBe('м2');
    expect(normalizeUnit('1000 шт')).toBe('шт');
    expect(normalizeUnit('пог.м')).toBe('м');
    expect(normalizeUnit('килограммов')).toBe('кг');
    expect(_normalizeUnit('м³')).toBe('м3');
  });

  test('a unit glued to the next word is split', () => {
    expect(unglueEstimateUnit('мтрубопроводасфасоннымичастями')).toBe('м');
    expect(unglueEstimateUnit('1задвижка')).toBe('шт');
    expect(unglueEstimateUnit('1кран')).toBe('шт');
    expect(unglueEstimateUnit('1труба')).toBe('шт');
    expect(unglueEstimateUnit('1 точка')).toBe('шт');
    expect(unglueEstimateUnit('1 теплообменник')).toBe('шт');
    expect(unglueEstimateUnit('1 термостат')).toBe('шт');
    expect(unglueEstimateUnit('1 табличка')).toBe('шт');
    expect(normalizeUnit('м2')).toBe('м2');
    expect(normalizeUnit('мешок')).toBe('мешок');
    expect(normalizeUnit('меш')).toBe('мешок');
    expect(normalizeUnit('меш.')).toBe('мешок');
    expect(normalizeUnit('мешки')).toBe('мешок');
    expect(normalizeUnit('мешков')).toBe('мешок');
    expect(invoiceUnitSelectValue('меш', ['шт', 'мешок'])).toBe('мешок');
  });

  test('keeps GESN multipliers and tonne notes instead of collapsing them', () => {
    expect(unglueEstimateUnit('100 м2')).toBe('');
    expect(unglueEstimateUnit('100 м2 оштукатуриваемой поверхности')).toBe('');
    expect(unglueEstimateUnit('100 м2 стяжки')).toBe('');
    expect(unglueEstimateUnit('100 м3 грунта')).toBe('');
    expect(unglueEstimateUnit('10 м2 покрытия')).toBe('');
    expect(unglueEstimateUnit('1000 м2 покрытия')).toBe('');
    expect(unglueEstimateUnit('1 т конструкций')).toBe('т');
    expect(unglueEstimateUnit('1 т оборудования')).toBe('т');
    expect(unglueEstimateUnit('1тконструкций')).toBe('т');
    expect(unglueEstimateUnit('1тоборудования')).toBe('т');
    expect(normalizeUnit('100 м2 оштукатуриваемой поверхности')).toBe('м2');
    expect(normalizeUnit('1 т конструкций')).toBe('т');
    expect(normalizeMeasure('40,544', '100 м2 оштукатуриваемой поверхности')).toEqual({
      qty: expect.closeTo(4054.4), unit: 'м2 оштукатуриваемой поверхности', factor: 100,
    });
    expect(normalizeMeasure('0,535', '1 т конструкций')).toEqual({
      qty: 0.535, unit: '1 т конструкций', factor: 1,
    });
  });

  test('normalizeMeasure expands prefixed estimate quantities', () => {
    expect(normalizeMeasure('0,23', '100 м2')).toEqual({ qty: 23, unit: 'м2', factor: 100 });
    expect(normalizeMeasure('0,5', '1000 шт')).toEqual({ qty: 500, unit: 'шт', factor: 1000 });
    expect(normalizeMeasure('7', 'шт')).toEqual({ qty: 7, unit: 'шт', factor: 1 });
  });

  test('a real volume of 100 square meters is not shown as 10000 or divided on save', () => {
    expect(normalizeMeasure(100, '100 м2')).toEqual({ qty: 100, unit: 'м2', factor: 1 });
    expect(fmtMeasure(100, '100 м2')).toBe('100 м2');
    expect(denormalizeMeasure(100, '100 м2', 100)).toBe(100);
    expect(denormalizeMeasure(23, '100 м2', 0.23)).toBeCloseTo(0.23);
  });

  test('denormalizeMeasure stores quantities back in imported units', () => {
    expect(denormalizeMeasure(23, '100 м2')).toBeCloseTo(0.23);
    expect(denormalizeMeasure(500, '1000 шт')).toBeCloseTo(0.5);
    expect(denormalizeMeasure(7, 'шт')).toBe(7);
  });

  test('fmtMeasure formats normalized quantities for Russian UI', () => {
    expect(fmtMeasure('0,23', '100 м2')).toBe('23 м2');
    expect(fmtMeasure('0,027', 'м3')).toBe('0,027 м3');
    expect(fmtMeasure('1,5', 'шт')).toBe('1,5 шт');
  });
});
