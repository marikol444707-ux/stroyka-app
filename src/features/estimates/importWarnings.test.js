import {parseWarningResponse} from './estimatePageActions';
test('обрабатывает обёртку и лишние запятые, не меняя текст замечания', () => {
  expect(parseWarningResponse('Ответ {"warnings":[{"message":"текст,]"},],}')).toEqual([{message:'текст,]'}]);
  expect(() => parseWarningResponse('{"warnings":[{"message":')).toThrow(/прочитать/);
});
