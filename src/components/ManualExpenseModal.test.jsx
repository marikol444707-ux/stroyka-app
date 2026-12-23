import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import ManualExpenseModal from './ManualExpenseModal';
import { createManualExpenseForm } from '../features/payments/paymentInitialForms';


function Harness() {
  const [form, setForm] = React.useState(createManualExpenseForm());
  return (
    <ManualExpenseModal
      addExpenseProject="Объект"
      setAddExpenseProject={jest.fn()}
      C={{text: '#111', textSec: '#666', textMuted: '#888', border: '#ddd', bg: '#fff', accent: '#f60'}}
      card={{}}
      inp={{}}
      btnO={{}}
      btnG={{}}
      newManualExpense={form}
      setNewManualExpense={setForm}
      isFinanceRole
      expenseCategories={[{id: 'materials', label: 'Материалы'}]}
      projects={[{id: 41, name: 'Объект'}]}
      visibleActiveProjects={items => items}
      API=""
      user={{id: 91, name: 'Клиентская подмена'}}
      loadAll={jest.fn()}
    />
  );
}


describe('ManualExpenseModal ownership payload', () => {
  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({ok: true});
    window.alert = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('submits the exact project ID and omits client-authored ownership names', async () => {
    render(<Harness />);
    fireEvent.change(screen.getByPlaceholderText('Сумма (₽) *'), {
      target: {value: '750'},
    });
    fireEvent.click(screen.getByRole('button', {name: /Добавить/}));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    const [, request] = global.fetch.mock.calls[0];
    const body = JSON.parse(request.body);
    expect(body).toEqual(expect.objectContaining({
      projectId: 41,
      amount: 750,
    }));
    expect(body).not.toHaveProperty('project');
    expect(body).not.toHaveProperty('addedBy');
    expect(request.body).not.toContain('Клиентская подмена');
  });

  it.each(['70050,25', '70 050,25', '70\u00a0050,25 ₽', '70\u202f050.25'])(
    'отправляет расход в рублях без потери копеек для %s', async amount => {
      render(<Harness />);
      fireEvent.change(screen.getByPlaceholderText('Сумма (₽) *'), {target:{value:amount}});
      fireEvent.click(screen.getByRole('button', {name:/Добавить/}));
      await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
      expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({amount:70050.25, projectId:41});
    });

  it.each(['', '0', '-50', '12 34', '15,123', '1e3', '100.00.05'])(
    'не проводит некорректный расход %s', async amount => {
      render(<Harness />);
      fireEvent.change(screen.getByPlaceholderText('Сумма (₽) *'), {target:{value:amount}});
      fireEvent.click(screen.getByRole('button', {name:/Добавить/}));
      await waitFor(() => expect(window.alert).toHaveBeenCalledTimes(1));
      expect(global.fetch).not.toHaveBeenCalled();
    });

  it.each([['70050', 70050], ['70 050,25 ₽', 70050.25]])(
    'сохраняет сумму %s при ручной статье и смене даты последним шагом', async (input, amount) => {
      render(<Harness />);
      fireEvent.change(screen.getByRole('combobox'), {target:{value:'__custom__'}});
      fireEvent.change(screen.getByPlaceholderText('За что / примечание'), {target:{value:'Перевозка груза'}});
      const field = screen.getByLabelText('Сумма расхода, ₽ *');
      fireEvent.change(field, {target:{value:input}});
      fireEvent.change(screen.getByLabelText('Статья расхода *'), {target:{value:'Доставка'}});
      fireEvent.change(screen.getByLabelText('Дата расхода'), {target:{value:'2026-12-10'}});
      expect(field).toHaveValue(input);
      expect(screen.getByRole('status')).toHaveTextContent('Будет записано 70 050');
      fireEvent.click(screen.getByRole('button', {name:/Добавить/}));
      await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
      expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({
        projectId:41, category:'Доставка', note:'Перевозка груза', amount, date:'2026-12-10',
      });
    });

  it('uses the object card id when two objects share the displayed name', async () => {
    function Pinned() {
      const [form, setForm] = React.useState(createManualExpenseForm({ projectId: 42, projectName: 'Объект' }));
      return (
        <ManualExpenseModal
          addExpenseProject="Объект"
          setAddExpenseProject={jest.fn()}
          C={{text: '#111', textSec: '#666', textMuted: '#888', border: '#ddd', bg: '#fff', accent: '#f60'}}
          card={{}}
          inp={{}}
          btnO={{}}
          btnG={{}}
          newManualExpense={form}
          setNewManualExpense={setForm}
          isFinanceRole
          expenseCategories={[{id: 'materials', label: 'Материалы'}]}
          projects={[{id: 41, name: 'Объект'}, {id: 42, name: 'Объект'}]}
          visibleActiveProjects={items => items}
          API=""
          loadAll={jest.fn()}
        />
      );
    }
    render(<Pinned />);
    fireEvent.change(screen.getByPlaceholderText('Сумма (₽) *'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: /Добавить/ }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).projectId).toBe(42);
  });
});
