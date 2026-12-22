import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import WorkMaterialAccountingPanel from './WorkMaterialAccountingPanel';
import { useLedger } from './ledgerUi';

jest.mock('./ledgerUi', () => ({ useLedger: jest.fn(), formatMoney: String }));
jest.mock('./materialSources', () => ({ workMaterialAccountingEnabled: () => true }));
jest.mock('./WorkSubmissionRecovery', () => () => null);
jest.mock('../uploads/useProtectedFileObjectUrl', () => () => ({ src: 'blob:local' }));
jest.mock('../uploads/uploadActions', () => ({ createUploadActions: () => ({ uploadPhoto: async () => '/uploads/qa.jpg' }) }));

const entries = [
  { id: 1, source: 'personal', name: 'Кабель', unit: 'м', quantity: 1, defectQuantity: 0.75 },
  { id: 2, source: 'warehouse', name: 'Кабель', unit: 'м', quantity: 0.3, defectQuantity: 0.1 },
];
const defect = { id: 5, status: 'pending', items: [{ name: 'Кабель', unit: 'м', quantity: 0.1, entryId: 2 }], photos: [] };
const submit = jest.fn(async () => true);
const props = { API: '', journal: { id: 11 }, companyContext: { selectedCompanyId: 2 }, user: { id: 7 }, C: {} };
const change = (field, value) => fireEvent.change(field, { target: { value } });
const button = name => screen.getByRole('button', { name });
const setup = (overrides = {}) => useLedger.mockReturnValue({
  data: { journalId: 11, entries, defects: [], canCorrect: true, canRecordDefect: true, ...overrides },
  submit, setError: jest.fn(),
});
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  submit.mockClear();
  setup();
});

test('rejects unchanged, empty and reserved amounts while allowing exact correction to the defect limit', async () => {
  render(<WorkMaterialAccountingPanel {...props} />);
  fireEvent.click(screen.getAllByText('Исправить')[0]);
  change(screen.getByLabelText('Причина исправления'), 'Уточнили');
  const save = button('Сохранить исправление');
  const field = screen.getByLabelText('Правильное количество');
  for (const invalid of ['1', '', '-1', '0.749999', '0.7500001']) {
    change(field, invalid);
    expect(save).toBeDisabled();
  }
  change(field, '0,75');
  fireEvent.click(save);
  await waitFor(() => expect(submit).toHaveBeenCalledWith('/work-journal/11/material-corrections',
    expect.objectContaining({ quantity: '0.75', expectedQuantity: 1, entryId: 1 })));
});

test('an invalid row never silently drops from a mixed defect report, available quantities are exact', async () => {
  render(<WorkMaterialAccountingPanel {...props} />);
  change(screen.getByLabelText('Причина брака'), 'Проверили');
  fireEvent.change(screen.getByLabelText('Фотографии брака'), { target: { files: [new File(['test'], 'qa.jpg')] } });
  await screen.findByAltText('Материал с браком');
  const save = button('Зафиксировать брак');
  expect(save).toBeDisabled();
  const [personal, warehouse] = screen.getAllByPlaceholderText('Количество брака');
  change(personal, '0.25');
  for (const value of ['-1', '0.21', '0.2000001']) {
    change(warehouse, value);
    expect(save).toBeDisabled();
  }
  change(warehouse, '0,2');
  fireEvent.click(save);
  expect(submit).toHaveBeenCalledWith('/work-journal/11/material-defects',
    expect.objectContaining({ items: [{ entryId: 1, quantity: '0.25' }, { entryId: 2, quantity: '0.2' }] }));
});

test('a change of company clears the open correction and evidence draft', () => {
  const view = render(<WorkMaterialAccountingPanel {...props} />);
  fireEvent.click(screen.getAllByText('Исправить')[0]);
  change(screen.getByLabelText('Причина брака'), 'В первой компании');
  view.rerender(<WorkMaterialAccountingPanel {...props} companyContext={{ selectedCompanyId: 3 }} />);
  expect(screen.queryByLabelText('Правильное количество')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Причина брака')).toHaveValue('');
});

test('read-only roles have no decision control and another journal cannot be submitted', () => {
  setup({ canCorrect: false, canRecordDefect: false, canDisputeDefect: false, defects: [defect] });
  const view = render(<WorkMaterialAccountingPanel {...props} />);
  expect(screen.queryByText('Решение по ответственности')).not.toBeInTheDocument();
  setup({ journalId: 12 });
  view.rerender(<WorkMaterialAccountingPanel {...props} />);
  expect(screen.queryByText('Исправить')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toBeInTheDocument();
});

test('confirmation requires a valid unit price and evidence for each line', () => {
  setup({ canConfirmDefect: true, canDisputeDefect: true, defects: [defect] });
  render(<WorkMaterialAccountingPanel {...props} />);
  fireEvent.click(screen.getByText('Решение по ответственности'));
  change(screen.getByLabelText('Причина решения'), 'Осмотр');
  change(screen.getByLabelText('Договорное основание штрафа'), 'Пункт 3');
  const save = button('Подтвердить штраф');
  expect(save).toBeDisabled();
  change(screen.getByLabelText('Документ о стоимости'), 'Накладная');
  change(screen.getByLabelText(/цена за/), '5.009');
  expect(save).toBeDisabled();
  change(screen.getByLabelText(/цена за/), '5,01');
  expect(save).toBeEnabled();
});
