import {fireEvent, render, screen} from '@testing-library/react';
import DocumentRecognitionPanel from './DocumentRecognitionPanel';

const original = global.fetch;
afterEach(() => {global.fetch = original; jest.restoreAllMocks();});
test('при изменении источника нельзя применить старый результат или создать дубль', async () => {
  const create = jest.fn();
  const response = {ok:true,source:'heuristic',suggestedCrmDocument:{title:'Счёт'}};
  global.fetch = jest.fn(async () => ({ok:true,json:async () => response}));
  render(<DocumentRecognitionPanel C={{}} onCreateCrmDocument={create}/>);
  const text = screen.getByRole('textbox');
  const analyze = screen.getByRole('button',{name:'Распознать'});
  const label = 'Добавить в документы CRM';
  fireEvent.change(text,{target:{value:'Первый'}});
  fireEvent.click(analyze);
  expect(await screen.findByText(label)).toBeVisible();
  fireEvent.change(text,{target:{value:'Второй'}});
  expect(screen.queryByText(label)).toBeNull();
  fireEvent.click(analyze);
  fireEvent.click(await screen.findByText(label));
  expect(await screen.findByRole('button',{name:'Распознать'})).toBeEnabled();
  expect(screen.queryByText(label)).toBeNull();
  expect(create).toHaveBeenCalledTimes(1);
});

test('ошибка загрузки не блокирует форму', async () => {
  jest.spyOn(window, 'alert').mockImplementation(() => {});
  render(<DocumentRecognitionPanel C={{}} uploadPhoto={async () => {throw Error();}}/>);
  fireEvent.change(screen.getByLabelText('Загрузить документ'), {target:{files:[new File(['test'],'test.pdf')]}});
  expect(await screen.findByRole('button',{name:'Распознать'})).toBeEnabled();
});
