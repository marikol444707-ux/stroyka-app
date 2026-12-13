import { phoneMask } from './phoneMask';

test('единая маска при вводе, вставке и удалении номера', () => {
  expect(phoneMask('')).toBe('');
  expect(phoneMask('80000000000')).toBe('+7 (000) 000-00-00');
  expect(phoneMask('+7 (000) 000-00-00')).toBe('+7 (000) 000-00-00');
  expect(phoneMask('000')).toBe('+7 (000');
});
