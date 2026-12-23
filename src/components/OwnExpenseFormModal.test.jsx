import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import OwnExpenseFormModal from './OwnExpenseFormModal';
import { createOwnExpenseForm } from '../features/payments/paymentInitialForms';


function Harness({canLinkStaff = false, setShowOwnExpenseForm = jest.fn(), loadAll = jest.fn(), notify = jest.fn(), appendPhotos, fileSrc = value => value}) {
  const [form, setForm] = React.useState(createOwnExpenseForm());
  return (
    <OwnExpenseFormModal
      showOwnExpenseForm
      canLinkStaff={canLinkStaff}
      setShowOwnExpenseForm={setShowOwnExpenseForm}
      C={{text: '#111', textSec: '#666', textMuted: '#888', border: '#ddd', bg: '#fff', accent: '#f60'}}
      card={{}}
      inp={{}}
      btnO={{}}
      btnG={{}}
      projectOptions={[{id: 41, name: 'Объект'}]}
      expenseCategories={[{id: 'other', label: 'Прочее'}]}
      newOwnExpense={form}
      setNewOwnExpense={setForm}
      API=""
      user={{id: 999, name: 'Клиентская подмена'}}
      loadAll={loadAll}
      notify={notify}
      appendPhotos={appendPhotos}
      fileSrc={fileSrc}
    />
  );
}


describe('OwnExpenseFormModal ownership payload', () => {
  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({ok: true, id: 31})});
    window.alert = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const enter = (field, value) => fireEvent.change(screen.getByPlaceholderText(field), {target: {value}});
  const send = () => fireEvent.click(screen.getByRole('button', {name: /Отправить/}));

  it('shows what is missing in quick actions and submits once after fixing the amount and date', async () => {
    const close = jest.fn();
    render(<Harness setShowOwnExpenseForm={close}/>);
    enter('За что потрачено *', '   ');
    send();
    expect(screen.getByRole('alert')).toHaveTextContent(/за что/i);
    enter('За что потрачено *', ' Доставка ');
    for (const value of ['', '0', '-1', '1e3', '1 00,55', '1.234']) {
      enter('Сумма (₽) *', value);
      send();
      expect(screen.getByRole('alert')).toHaveTextContent(/сумм/i);
    }
    expect(global.fetch).not.toHaveBeenCalled();
    enter('Сумма (₽) *', '70 050,25 ₽');
    fireEvent.change(screen.getByLabelText('Дата расхода'), {target: {value: '2026-12-23'}});
    expect(screen.getByText(/70 050,25 ₽/)).toBeInTheDocument();
    send();
    await waitFor(() => expect(close).toHaveBeenCalledWith(false));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({
      category: 'other', description: 'Доставка', amount: 70050.25, date: '2026-12-23', photoUrl: '',
    });
  });

  it.each(['offline', 'server', 'html', 'missing id', 'redirect'])('prevents blind resubmission after %s', async reason => {
    const close = jest.fn();
    if (reason === 'offline') global.fetch.mockRejectedValue(new Error('offline'));
    else global.fetch.mockResolvedValue({
      ok: reason !== 'server', status: reason === 'server' ? 503 : 200, redirected: reason === 'redirect',
      json: async () => {
        if (reason === 'html') throw new SyntaxError();
        return reason === 'missing id' ? {ok: true} : {ok: true, id: 25};
      },
    });
    render(<Harness setShowOwnExpenseForm={close}/>);
    enter('За что потрачено *', 'Доставка');
    enter('Сумма (₽) *', '12.30');
    send();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Мои траты/);
    expect(screen.getByPlaceholderText('Сумма (₽) *')).toHaveValue('12.30');
    send();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole('button', {name: /Закрыть/})).toBeEnabled();
  });

  it('confirms the saved amount immediately without waiting for a slow list', async () => {
    let finish;
    const loadAll = jest.fn(() => new Promise(resolve => { finish = resolve; }));
    render(<Harness loadAll={loadAll}/>);
    enter('За что потрачено *', 'Доставка');
    enter('Сумма (₽) *', '70050,25');
    await act(async () => { send(); });
    expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/№31 сохранена.*70 050,25 ₽/));
    await act(async () => { finish(); });
  });

  it('acknowledges a saved expense even when reloading the list fails', async () => {
    const close = jest.fn();
    render(<Harness loadAll={jest.fn().mockRejectedValue(new Error('offline'))} setShowOwnExpenseForm={close}/>);
    enter('За что потрачено *', 'Доставка');
    enter('Сумма (₽) *', '0,01');
    send();
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/№31 сохранена.*Список не обновился/)));
    expect(close).toHaveBeenCalledWith(false);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('only offers an explicit staff link to personnel managers (%s)', async canLinkStaff => {
    const close = jest.fn();
    const detail = 'Сотрудник текущего пользователя не определён однозначно';
    global.fetch.mockResolvedValueOnce({ok: false, status: 409, json: async () => ({detail})})
      .mockResolvedValueOnce({ok: true, json: async () => ({ok: true, staffId: 91})});
    render(<Harness canLinkStaff={canLinkStaff} setShowOwnExpenseForm={close}/>);
    enter('За что потрачено *', 'Доставка');
    enter('Сумма (₽) *', '700,25');
    send();
    expect(await screen.findByRole('alert')).toHaveTextContent(/карточк/i);
    const link = screen.queryByRole('button', {name: /Связать/});
    expect(global.fetch).toHaveBeenCalledTimes(1);
    if (!canLinkStaff) {
      expect(link).toBeNull();
      return;
    }
    await act(async () => { fireEvent.click(link); });
    expect(global.fetch.mock.calls[1]).toEqual(['/staff/current-user-link', {method: 'POST'}]);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByPlaceholderText('Сумма (₽) *')).toHaveValue('700,25');
    expect(screen.getByRole('status')).toHaveTextContent(/связан/i);
    send();
    await waitFor(() => expect(close).toHaveBeenCalledWith(false));
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it('submits an exact project ID and no client-authored employee identity', async () => {
    render(<Harness />);
    fireEvent.change(screen.getAllByRole('combobox')[0], {target: {value: '41'}});
    fireEvent.change(screen.getByPlaceholderText('За что потрачено *'), {
      target: {value: 'Бензин'},
    });
    fireEvent.change(screen.getByPlaceholderText('Сумма (₽) *'), {
      target: {value: '500'},
    });
    fireEvent.click(screen.getByRole('button', {name: /Отправить/}));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    const [, request] = global.fetch.mock.calls[0];
    const body = JSON.parse(request.body);
    expect(body).toEqual(expect.objectContaining({projectId: 41, amount: 500}));
    expect(body).not.toHaveProperty('projectName');
    expect(body).not.toHaveProperty('employeeId');
    expect(body).not.toHaveProperty('employeeName');
    expect(request.body).not.toContain('Клиентская подмена');
  });

  it('keeps the form open and shows the backend detail when creation is rejected', async () => {
    const setShowOwnExpenseForm = jest.fn();
    const loadAll = jest.fn();
    const notify = jest.fn();
    global.fetch.mockResolvedValue({
      ok: false,
      status: 409,
      json: jest.fn().mockResolvedValue({
        detail: 'Аккаунт не связан с карточкой сотрудника',
      }),
    });

    render(
      <Harness
        setShowOwnExpenseForm={setShowOwnExpenseForm}
        loadAll={loadAll}
        notify={notify}
      />
    );
    fireEvent.change(screen.getByPlaceholderText('За что потрачено *'), {
      target: {value: 'Бензин'},
    });
    fireEvent.change(screen.getByPlaceholderText('Сумма (₽) *'), {
      target: {value: '500'},
    });
    fireEvent.click(screen.getByRole('button', {name: /Отправить/}));

    expect(await screen.findByRole('alert')).toHaveTextContent('Аккаунт не связан с карточкой сотрудника');
    expect(setShowOwnExpenseForm).not.toHaveBeenCalled();
    expect(loadAll).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('За что потрачено *')).toHaveValue('Бензин');
  });
});

describe('OwnExpenseFormModal receipt previews and pending submission', () => {
  const originalFetch = global.fetch;
  const originalAlert = window.alert;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    global.fetch = jest.fn();
    window.alert = jest.fn();
    URL.createObjectURL = jest.fn().mockReturnValue('blob:expense-receipt');
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    window.alert = originalAlert;
    if (originalCreateObjectURL) URL.createObjectURL = originalCreateObjectURL;
    else delete URL.createObjectURL;
    if (originalRevokeObjectURL) URL.revokeObjectURL = originalRevokeObjectURL;
    else delete URL.revokeObjectURL;
  });

  it('loads an uploaded tenant receipt with authenticated blob fetch before rendering its preview', async () => {
    const receiptUrl = '/tenant-files/91/content';
    const blob = new Blob(['receipt'], {type: 'image/png'});
    global.fetch.mockResolvedValue({ok: true, blob: async () => blob});
    const appendPhotos = jest.fn().mockResolvedValue(receiptUrl);
    const {container, unmount} = render(
      <Harness appendPhotos={appendPhotos} fileSrc={value => 'https://api.test' + value}/>,
    );
    const file = new File(['receipt'], 'receipt.png', {type: 'image/png'});
    fireEvent.change(container.querySelector('input[type="file"][multiple]'), {target: {files: [file]}});

    await waitFor(() => expect(appendPhotos).toHaveBeenCalledTimes(1));
    expect(appendPhotos.mock.calls[0][2]).toMatchObject({projectScoped: false});
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      'https://api.test' + receiptUrl,
      expect.objectContaining({credentials: 'include', cache: 'no-store'}),
    ));
    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', 'blob:expense-receipt'));
    expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
    expect(global.fetch.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:expense-receipt');
  });

  it('waits for the receipt and posts the uploaded file with the exact selected project', async () => {
    let finish;
    const appendPhotos = jest.fn(() => new Promise(resolve => { finish = resolve; }));
    const {container} = render(<Harness appendPhotos={appendPhotos}/>);
    fireEvent.change(screen.getAllByRole('combobox')[0], {target: {value: '41'}});
    fireEvent.change(screen.getByPlaceholderText('За что потрачено *'), {target: {value: 'Бензин'}});
    fireEvent.change(screen.getByPlaceholderText('Сумма (₽) *'), {target: {value: '500,25'}});
    fireEvent.change(container.querySelector('input[type=file]'), {target: {files: [new File(['a'], 'a.png')]}});
    expect(screen.getByRole('button', {name: /Загружаем/})).toBeDisabled();
    expect(appendPhotos.mock.calls[0][2]).toMatchObject({projectId: '41', surfaceError: true});
    expect(global.fetch).not.toHaveBeenCalled();
    global.fetch.mockResolvedValue({ok: true, json: async () => ({ok: true, id: 31})});
    await act(async () => { finish('/receipt.png'); });
    await act(async () => { fireEvent.click(screen.getByRole('button', {name: /Отправить/})); });
    const posts = global.fetch.mock.calls.filter(([, options]) => options?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0][1].body)).toMatchObject({photoUrl: '/receipt.png', projectId: 41, amount: 500.25});
  });

  it('retains the successfully uploaded receipt and reports a partial upload', async () => {
    const failure = Object.assign(new Error('Слишком большой файл'), {partialValue: '/first.png'});
    const {container} = render(<Harness appendPhotos={jest.fn().mockRejectedValue(failure)}/>);
    fireEvent.change(container.querySelector('input[type=file]'), {target: {files: [new File(['a'], 'a.png'), new File(['b'], 'b.png')]}});
    expect(await screen.findByRole('alert')).toHaveTextContent(/Слишком большой файл/);
    expect(screen.getByRole('button', {name: /Убрать из списка/})).toBeEnabled();
    expect(screen.getByRole('button', {name: /Отправить/})).toBeEnabled();
  });

  it('disables pending submission and does not create two expenses when send is clicked twice', async () => {
    let resolvePost;
    global.fetch.mockReturnValue(new Promise(resolve => { resolvePost = resolve; }));
    const notify = jest.fn();
    const loadAll = jest.fn().mockResolvedValue(undefined);
    const setShowOwnExpenseForm = jest.fn();
    render(<Harness notify={notify} loadAll={loadAll} setShowOwnExpenseForm={setShowOwnExpenseForm}/>);
    fireEvent.change(screen.getByPlaceholderText('За что потрачено *'), {target: {value: 'Бензин'}});
    fireEvent.change(screen.getByPlaceholderText('Сумма (₽) *'), {target: {value: '500'}});
    const submit = screen.getByRole('button', {name: /Отправить/});
    fireEvent.click(submit);
    const disabledDuringRequest = submit.disabled;
    fireEvent.click(submit);
    const requestsDuringPending = global.fetch.mock.calls.length;
    expect(notify).not.toHaveBeenCalled();
    expect(loadAll).not.toHaveBeenCalled();
    expect(setShowOwnExpenseForm).not.toHaveBeenCalled();
    await act(async () => { resolvePost({ok: true, json: async () => ({ok: true, id: 31})}); });

    expect({requestsDuringPending, disabledDuringRequest}).toEqual({
      requestsDuringPending: 1, disabledDuringRequest: true,
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(loadAll).toHaveBeenCalledTimes(1);
    expect(setShowOwnExpenseForm).toHaveBeenCalledTimes(1);
  });
});
