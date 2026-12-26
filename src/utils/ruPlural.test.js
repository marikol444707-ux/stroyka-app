import { ruCount, ruPlural } from './ruPlural';

test('russian plural forms for projects and requests', () => {
  expect(ruPlural(1, 'активный проект', 'активных проекта', 'активных проектов')).toBe('активный проект');
  expect(ruPlural(2, 'активный проект', 'активных проекта', 'активных проектов')).toBe('активных проекта');
  expect(ruPlural(5, 'активный проект', 'активных проекта', 'активных проектов')).toBe('активных проектов');
  expect(ruCount(1, 'заявка', 'заявки', 'заявок')).toBe('1 заявка');
  expect(ruCount(2, 'заявка', 'заявки', 'заявок')).toBe('2 заявки');
  expect(ruCount(5, 'заявка', 'заявки', 'заявок')).toBe('5 заявок');
});
