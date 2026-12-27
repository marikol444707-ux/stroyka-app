import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import CompanyCardUpload from './CompanyCardUpload';
import {applyRecognizedForm, clientFormFromRecognition} from './applyRecognizedForm';

test('parses pasted card text and keeps manual fields', async () => {
  const onParsed = jest.fn();
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({
      ok: true,
      form: {name: 'ООО Карточка', inn: '2632000000', phone: '+7 865 000-00-00'},
      warnings: [],
    }),
  }));
  render(<CompanyCardUpload API="" C={{}} inp={{}} btnG={{}} btnO={{}} onParsed={onParsed} />);
  fireEvent.change(screen.getByLabelText('Текст карточки предприятия'), {target: {value: 'ИНН 2632000000'}});
  fireEvent.click(screen.getByText('Распознать карточку'));
  await waitFor(() => expect(onParsed).toHaveBeenCalled());
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).text).toBe('ИНН 2632000000');
  const merged = applyRecognizedForm({name: 'Ручное имя', inn: ''}, clientFormFromRecognition(onParsed.mock.calls[0][0]));
  expect(merged.name).toBe('Ручное имя');
  expect(merged.inn).toBe('2632000000');
});
