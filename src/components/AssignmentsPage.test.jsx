import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AssignmentsPage, { isTaskAssignedToUser, isTaskOverdue } from './AssignmentsPage';
import { AssignmentLink } from '../features/notifications/AssignmentLink';

jest.mock('../features/assignment-daily-drafts/AssignmentDailyDraftPreviewPanel', () => () => (
  <div>Дублирующий черновик назначений</div>
));

test('executor sees my tasks and a manager sees review and overdue filters', () => {
  const tasks = [
    {id: 1, companyId: 2, title: 'Моя работа', status: 'Новое', assignedRole: 'прораб', assignedTo: 'Пётр'},
    {id: 2, companyId: 2, title: 'Чужой отчёт', status: 'На проверке', assignedRole: 'мастер', assignedTo: 'Иван',
      latestReport: {id: 9, authorId: 4, text: 'Готово'}},
  ];
  const executor = render(<AssignmentsPage C={{}} user={{id: 3, name: 'Пётр', role: 'прораб', companyId: 2}}
    aiTasks={tasks} projects={[]} users={[]}/>);
  expect(screen.getByText('Мои задачи')).toBeInTheDocument();
  expect(screen.getByText('Моя работа')).toBeInTheDocument();
  expect(screen.queryByText('Чужой отчёт')).toBeNull();
  executor.unmount();
  render(<AssignmentsPage C={{}} user={{id: 8, name: 'Автор', role: 'директор', companyId: 2}}
    aiTasks={tasks} projects={[]} users={[]}/>);
  expect(screen.getAllByText('На проверке').length).toBeGreaterThan(0);
  expect(screen.getByText('Просрочены')).toBeInTheDocument();
  expect(screen.getByText('Чужой отчёт')).toBeInTheDocument();
});

test('director opens the open register when nothing is waiting for approval', () => {
  render(<AssignmentsPage C={{}} user={{id: 8, name: 'Автор', role: 'директор', companyId: 2}}
    selectedCompanyId={2} projects={[]} users={[]}
    aiTasks={[{id: 3, companyId: 2, title: 'Открытая задача', status: 'Новое', assignedRole: 'прораб', assignedTo: 'Пётр'}]}/>);
  expect(screen.getByRole('button', {name: /Открытые/})).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Открытая задача')).toBeInTheDocument();
});

test('dashboard shortcut keeps the linked register filter', () => {
  const actor = {id: 8, name: 'Автор', role: 'директор', companyId: 2};
  const tasks = [
    {id: 3, companyId: 2, title: 'Открытая задача', status: 'Новое', assignedRole: 'прораб', assignedTo: 'Пётр'},
    {id: 4, companyId: 2, title: 'Моя задача директора', status: 'Новое', assignedRole: 'директор', assignedTo: 'Автор'},
  ];
  function ShortcutWorkflow({scope}) {
    const link = React.useState({intent: 'scope', scope, userId: 8, companyId: 2});
    return <AssignmentLink.Provider value={link}>
      <AssignmentsPage C={{}} user={actor} selectedCompanyId={2} selectedCompanyMode="company"
        aiTasks={tasks} projects={[]} users={[]}/>
    </AssignmentLink.Provider>;
  }
  const mine = render(<ShortcutWorkflow scope="mine"/>);
  expect(screen.getByRole('button', {name: /Мои задачи/})).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Моя задача директора')).toBeInTheDocument();
  expect(screen.queryByText('Открытая задача')).toBeNull();
  mine.unmount();
  const all = render(<ShortcutWorkflow scope="all"/>);
  expect(screen.getByRole('button', {name: /Все$/})).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Открытая задача')).toBeInTheDocument();
  expect(screen.getByText('Моя задача директора')).toBeInTheDocument();
  all.unmount();
  render(<ShortcutWorkflow scope="overdue"/>);
  expect(screen.getByRole('button', {name: /Просрочены/})).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByText('Открытая задача')).toBeNull();
  expect(screen.queryByText('Моя задача директора')).toBeNull();
});

test('keeps brigade work assignment out of the general поручения page', () => {
  render(
    <AssignmentsPage
      C={{
        accent: '#f60', accentLight: '#321', border: '#456', bg: '#012', bgWhite: '#123',
        text: '#fff', textSec: '#ccd', textMuted: '#99a', info: '#39f', infoLight: '#123',
        infoBorder: '#369', success: '#3c9', successLight: '#132', successBorder: '#396',
        warning: '#fc3', warningLight: '#321', warningBorder: '#963', danger: '#f66',
        dangerLight: '#311', dangerBorder: '#933',
      }}
      aiTasks={[]}
      projects={[]}
      users={[]}
      user={{role: 'директор', name: 'Директор'}}
      btnB={{}}
      btnG={{}}
      btnO={{}}
      btnR={{}}
      card={{}}
      inp={{}}
    />,
  );

  expect(screen.getByRole('heading', {name: 'Поручения'})).toBeInTheDocument();
  expect(screen.queryByText('Дублирующий черновик назначений')).not.toBeInTheDocument();
});

test('a new assignment cannot be addressed to a platform role', () => {
  render(
    <AssignmentsPage
      C={{
        accent: '#f60', accentLight: '#321', border: '#456', bg: '#012', bgWhite: '#123',
        text: '#fff', textSec: '#ccd', textMuted: '#99a', info: '#39f', infoLight: '#123',
        infoBorder: '#369', success: '#3c9', successLight: '#132', successBorder: '#396',
        warning: '#fc3', warningLight: '#321', warningBorder: '#963', danger: '#f66',
        dangerLight: '#311', dangerBorder: '#933',
      }}
      aiTasks={[]}
      projects={[{ id: 1, name: 'Объект' }]}
      users={[
        { id: 2, name: 'Сметчик', role: 'сметчик' },
        { id: 2, name: 'Сметчик', role: 'сметчик' },
        { id: 3, name: 'Владелец', role: 'system_owner' },
      ]}
      user={{ role: 'директор', name: 'Директор' }}
      btnB={{}} btnG={{}} btnO={{}} btnR={{}} card={{}} inp={{}}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Поручение/ }));
  const role = screen.getByLabelText('Роль исполнителя');
  const values = within(role).getAllByRole('option').map(option => option.textContent);
  expect(values.join(' ')).not.toMatch(/Владелец платформы|Поддержка платформы/);
  expect(values).toContain('Сметчик');
  expect(screen.getAllByText('Сметчик / Сметчик')).toHaveLength(1);
  expect(screen.queryByText(/Владелец платформы/)).toBeNull();
});

test('a task due 2026-12-15 is not overdue on 2026-12-12 in Moscow', () => {
  expect(isTaskOverdue({ dueDate: '2026-12-15', status: 'Новое' }, '2026-12-12')).toBe(false);
  expect(isTaskOverdue({ dueDate: '2026-12-11T21:30:00.000Z', status: 'Новое' }, '2026-12-12')).toBe(false);
  expect(isTaskOverdue({ dueDate: '2026-12-11', status: 'Новое' }, '2026-12-12')).toBe(true);
});

test('a task assigned to the foreman role counts as mine for that company role', () => {
  const task = { assignedRole: 'прораб', assignedTo: '', status: 'Новое' };
  expect(isTaskAssignedToUser(task, { role: 'прораб', name: 'Пётр' })).toBe(true);
  expect(isTaskAssignedToUser(task, { role: 'user', name: 'Пётр' }, 'прораб')).toBe(true);
  expect(isTaskAssignedToUser({ ...task, assignedTo: 'Другой' }, { role: 'прораб', name: 'Пётр' })).toBe(false);
});

describe('N77 N78 N98 assignment actions', () => {
  const task = {id:8, companyId:4, projectId:6, title:'Осмотр', status:'Новое', assignedRole:'бригадир'};
  const props = {C:{}, user:{role:'бригадир'}, aiTasks:[task], openAiTaskAction:jest.fn(), closeAiTask:jest.fn()};
  test('opens the assignment itself and shows only relevant filter roles', () => {
    render(<AssignmentsPage {...props}/>);
    fireEvent.click(screen.getByRole('button',{name:'Открыть'}));
    expect(props.openAiTaskAction).not.toHaveBeenCalled();
    expect(screen.getByRole('region',{name:'Осмотр'})).toBeInTheDocument();
    expect(within(screen.getByText('Все роли').parentElement).getAllByRole('option')).toHaveLength(2);
  });
  test('archives a closed task and retrieves it separately', () => {
    const closed = {...task, status:'Закрыто'};
    const leader = {...props, user:{role:'директор'}, aiTasks:[closed]};
    const view = render(<AssignmentsPage {...leader}/>);
    fireEvent.click(screen.getByText('Все'));
    fireEvent.click(screen.getByText('В архив'));
    expect(leader.closeAiTask).toHaveBeenCalledWith(8, {archive:true});
    view.rerender(<AssignmentsPage {...leader} aiTasks={[{...closed, archivedAt:'2026-12-13'}]}/>);
    expect(screen.queryByText('Осмотр')).toBeNull();
    fireEvent.click(screen.getByText('Архив'));
    expect(screen.getByText('Осмотр')).toBeInTheDocument();
  });
});

test('the reviewer must supply a reason and cannot review their own work', async () => {
  const task={id:42,companyId:3,projectId:6,title:'Осмотр',status:'На проверке',
    assignedRole:'прораб',assignedTo:'Пётр',createdById:8,ownerScope:'company',
    latestReport:{id:93,authorId:7,text:'Готово'}};
  const props={C:{},aiTasks:[task],projects:[],users:[],closeAiTask:jest.fn(),card:{},btnO:{},btnR:{},btnB:{},btnG:{},inp:{}};
  const {rerender}=render(<AssignmentsPage {...props} user={{id:7,name:'Пётр',role:'директор'}}/>);
  expect(screen.queryByText(/Закрыть|Принять отчёт и закрыть/)).not.toBeInTheDocument();
  expect(screen.queryByText('Вернуть на доработку')).not.toBeInTheDocument();
  rerender(<AssignmentsPage {...props} user={{id:8,name:'Автор',role:'главный_инженер'}}/>);
  expect(screen.getByRole('button',{name:'Принять отчёт и закрыть'})).toBeEnabled();
  const revise=screen.getByRole('button',{name:'Вернуть на доработку'});
  expect(revise).toBeDisabled();
  fireEvent.change(screen.getByPlaceholderText('Для возврата укажите, что доработать'),{target:{value:'Нужен объём'}});
  fireEvent.click(revise);
  await waitFor(() => expect(revise).toBeEnabled());
  expect(props.closeAiTask).toHaveBeenCalledWith(42,{text:'Нужен объём',status:'На доработке',reportId:93});
});

test.each(['rejected', 'offline'])('only retries unconfirmed assignments after a partial batch failure (%s)', async failure => {
  const createAiTask = jest.fn().mockResolvedValue({id:3}).mockResolvedValueOnce({id:1});
  if (failure === 'offline') createAiTask.mockRejectedValueOnce(new Error('offline'));
  else createAiTask.mockResolvedValueOnce(null);
  render(<AssignmentsPage C={{}} user={{role:'директор'}} projects={[{id:1, name:'Лицей'}]}
    users={[{id:1,name:'Директор',role:'директор'}]} createAiTask={createAiTask}/>);
  fireEvent.click(screen.getByRole('button', {name:'Поручение'}));
  fireEvent.change(screen.getByLabelText('Объект поручения'), {target:{value:'Лицей'}});
  fireEvent.click(screen.getByText('Еще поручение'));
  const titles = screen.getAllByPlaceholderText('Что нужно сделать');
  fireEvent.change(titles[0], {target:{value:'Снять размеры'}});
  fireEvent.change(titles[1], {target:{value:'Сдать акт'}});
  screen.getAllByLabelText('Исполнитель').forEach(select => fireEvent.change(select, {target:{value:'Директор'}}));
  screen.getAllByLabelText('Срок поручения').forEach(input => fireEvent.change(input, {target:{value:'2026-12-31'}}));
  fireEvent.click(screen.getByText('Создать 2'));
  expect(screen.getByLabelText('Объект поручения')).toBeDisabled();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:/Все на проверке/})).toHaveAttribute('aria-pressed','true');
  expect(screen.getByPlaceholderText('Что нужно сделать')).toHaveValue('Сдать акт');
  fireEvent.click(screen.getByText('Создать'));
  await waitFor(() => expect(screen.queryByText('Новое поручение')).toBeNull());
  expect(screen.getByRole('button',{name:/Открытые/})).toHaveAttribute('aria-pressed','true');
  expect(createAiTask.mock.calls.map(([row]) => row.title)).toEqual(['Снять размеры', 'Сдать акт', 'Сдать акт']);
});

function startReportUpload(uploadPhoto) {
  const submitAiTaskReport = jest.fn().mockResolvedValue({id:9});
  const task = {id:8, title:'Осмотр', status:'В работе', assignedRole:'прораб'};
  render(<AssignmentsPage C={{}} user={{role:'прораб'}} aiTasks={[task]}
    uploadPhoto={uploadPhoto} submitAiTaskReport={submitAiTaskReport}/>);
  fireEvent.change(screen.getByPlaceholderText('Краткий отчет по поручению'), {target:{value:'Готово'}});
  const file = new File(['test'], 'акт.pdf', {type:'application/pdf'});
  fireEvent.change(screen.getByLabelText('Приложить файл к отчёту'), {target:{files:[file]}});
  return {submitAiTaskReport, send:screen.getByRole('button', {name:'Отправить отчет'})};
}

test('a report waits for the selected attachment before sending', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const {submitAiTaskReport, send} = startReportUpload(() => pending);
  expect(send).toBeDisabled();
  fireEvent.click(send);
  expect(submitAiTaskReport).not.toHaveBeenCalled();
  finish('/test.pdf');
  expect(await screen.findByText('акт.pdf')).toBeInTheDocument();
  fireEvent.click(send);
  await waitFor(() => expect(screen.getByPlaceholderText('Краткий отчет по поручению')).toHaveValue(''));
  expect(submitAiTaskReport).toHaveBeenCalledWith(8, expect.objectContaining({
    attachments:[expect.objectContaining({name:'акт.pdf', url:'/test.pdf'})],
  }));
});

test.each(['empty','error'])('failed upload requires an explicit decision (%s)', async failure => {
  const {send} = startReportUpload(() => failure === 'empty' ? Promise.resolve(null) : Promise.reject(new Error('offline')));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(send).toBeDisabled();
  fireEvent.click(screen.getByText('Продолжить без этого файла'));
  expect(send).toBeEnabled();
  expect(screen.getByPlaceholderText('Краткий отчет по поручению')).toHaveValue('Готово');
});

test('retrying a report reuses the key only for the same contents', async () => {
  const submitAiTaskReport = jest.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({id: 9});
  render(<AssignmentsPage C={{}} user={{role:'прораб'}} aiTasks={[{id:8, title:'Осмотр', status:'В работе', assignedRole:'прораб'}]}
    submitAiTaskReport={submitAiTaskReport}/>);
  fireEvent.change(screen.getByPlaceholderText('Краткий отчет по поручению'), {target:{value:'Готово'}});
  fireEvent.click(screen.getByRole('button', {name:'Отправить отчет'}));
  await waitFor(() => expect(submitAiTaskReport).toHaveBeenCalledTimes(1));
  const firstKey = submitAiTaskReport.mock.calls[0][1].requestKey;
  fireEvent.click(await screen.findByRole('button', {name:'Отправить отчет'}));
  await waitFor(() => expect(submitAiTaskReport).toHaveBeenCalledTimes(2));
  expect(submitAiTaskReport.mock.calls[1][1].requestKey).toBe(firstKey);
});

test('editing a report after a failed send issues a new request key', async () => {
  const submitAiTaskReport = jest.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({id: 9});
  render(<AssignmentsPage C={{}} user={{role:'прораб'}} aiTasks={[{id:8, title:'Осмотр', status:'В работе', assignedRole:'прораб'}]}
    submitAiTaskReport={submitAiTaskReport}/>);
  fireEvent.change(screen.getByPlaceholderText('Краткий отчет по поручению'), {target:{value:'Готово'}});
  fireEvent.click(screen.getByRole('button', {name:'Отправить отчет'}));
  await waitFor(() => expect(submitAiTaskReport).toHaveBeenCalledTimes(1));
  const firstKey = submitAiTaskReport.mock.calls[0][1].requestKey;
  fireEvent.change(await screen.findByPlaceholderText('Краткий отчет по поручению'), {target:{value:'Готово, фото приложено'}});
  fireEvent.click(await screen.findByRole('button', {name:'Отправить отчет'}));
  await waitFor(() => expect(submitAiTaskReport).toHaveBeenCalledTimes(2));
  expect(submitAiTaskReport.mock.calls[1][1].requestKey).not.toBe(firstKey);
  expect(submitAiTaskReport.mock.calls[1][1].text).toBe('Готово, фото приложено');
});

test('selecting a person first retains their role and user ID', async () => {
  const createAiTask = jest.fn().mockResolvedValue({id:7});
  render(<AssignmentsPage C={{}} user={{role:'директор'}} projects={[{id:1,name:'Лицей'}]}
    users={[{id:18,name:'Заместитель А',role:'зам_директора'}]} createAiTask={createAiTask}/>);
  fireEvent.click(screen.getByRole('button',{name:'Поручение'}));
  fireEvent.change(screen.getByLabelText('Объект поручения'),{target:{value:'Лицей'}});
  fireEvent.change(screen.getByPlaceholderText('Что нужно сделать'),{target:{value:'Сверка'}});
  fireEvent.change(screen.getByLabelText('Исполнитель'),{target:{value:'Заместитель А'}});
  fireEvent.change(screen.getByLabelText('Срок поручения'),{target:{value:'2026-12-31'}});
  expect(screen.getByLabelText('Роль исполнителя')).toHaveValue('зам_директора');
  fireEvent.click(screen.getByText('Создать'));
  await waitFor(() => expect(screen.queryByText('Новое поручение')).toBeNull());
  const [row] = createAiTask.mock.calls[0];
  expect(row).toMatchObject({assignedRole:'зам_директора', assignedTo:'Заместитель А'});
  expect(JSON.parse(row.actionPayload).assignedUserId).toBe('18');
});


test('incoming report leaves the queue after return and is visible in the executor work list',async()=>{
  const actor={id:8,name:'Автор',role:'директор',companyId:2};
  const executor={id:9,name:'Мастер',role:'мастер',companyId:2};
  const latestReport={id:31,authorId:9,authorName:'Мастер',text:'Работа выполнена',status:'На проверке'};
  const task={id:21,companyId:2,title:'Снять размеры',status:'На проверке',ownerScope:'company',
    createdById:8,assignedTo:'Мастер',assignedRole:'мастер',latestReport,reports:[latestReport]};
  const closeAiTask=jest.fn().mockResolvedValue({id:21});
  const props={C:{},user:actor,aiTasks:[task],closeAiTask,selectedCompanyId:2};
  const {rerender,unmount}=render(<AssignmentsPage {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:/На согласование/}));
  fireEvent.change(screen.getByPlaceholderText('Для возврата укажите, что доработать'),{target:{value:'Добавить размеры'}});
  fireEvent.click(screen.getByRole('button',{name:'Вернуть на доработку'}));
  await waitFor(()=>expect(closeAiTask).toHaveBeenCalledWith(21,{reportId:31,status:'На доработке',text:'Добавить размеры'}));
  // Model the existing server refresh; the UI does not create or copy another task.
  const returnedReport={id:32,authorId:8,authorName:'Автор',text:'Добавить размеры',status:'На доработке'};
  const returned={...task,status:'На доработке',latestReport:returnedReport,reports:[returnedReport,latestReport]};
  rerender(<AssignmentsPage {...props} aiTasks={[returned]}/>);
  expect(screen.queryByRole('heading',{name:task.title})).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:/0 На согласование/})).toBeInTheDocument();
  unmount();
  render(<AssignmentsPage {...props} user={executor} aiTasks={[returned]}/>);
  expect(screen.getByRole('heading',{name:task.title})).toBeInTheDocument();
  expect(screen.getByText('Добавить размеры')).toBeInTheDocument();
  expect(screen.getByText('Работа выполнена')).toBeInTheDocument();
});

test('reopening the same report notification uses the same card and retains the accepted report',()=>{
  const actor={id:8,name:'Автор',role:'директор',companyId:2};
  const report={id:31,authorId:9,text:'Принятый объём',authorName:'Мастер',status:'Закрыто'};
  const task={id:21,companyId:2,title:'Проверка объёма',status:'Закрыто',latestReport:report,reports:[report]};
  const createAiTask=jest.fn();
  const submitAiTaskReport=jest.fn();
  const closeAiTask=jest.fn();
  function NotificationWorkflow(){
    const link=React.useState(null);
    return <AssignmentLink.Provider value={link}>
      <button onClick={()=>link[1]({id:21,userId:8,companyId:2})}>Уведомление отчёта</button>
      <AssignmentsPage C={{}} user={actor} selectedCompanyId={2} aiTasks={[task]}
        createAiTask={createAiTask} submitAiTaskReport={submitAiTaskReport} closeAiTask={closeAiTask}/>
    </AssignmentLink.Provider>;
  }
  render(<NotificationWorkflow/>);
  fireEvent.click(screen.getByRole('button',{name:/На согласование/}));
  expect(screen.queryByRole('heading',{name:task.title})).not.toBeInTheDocument();
  const notification=screen.getByRole('button',{name:'Уведомление отчёта'});
  fireEvent.click(notification);
  fireEvent.click(notification);
  expect(screen.getAllByRole('heading',{name:task.title})).toHaveLength(1);
  expect(screen.getByText('Принятый объём')).toBeInTheDocument();
  expect(createAiTask).not.toHaveBeenCalled();
  expect(submitAiTaskReport).not.toHaveBeenCalled();
  expect(closeAiTask).not.toHaveBeenCalled();
});

test('acceptance closes the original report and it remains available in the same register',async()=>{
  const actor={id:8,name:'Автор',role:'директор',companyId:2};
  const report={id:31,authorId:9,text:'Итоговый объём',authorName:'Мастер',status:'Отчет отправлен'};
  const task={id:21,companyId:2,title:'Принять объём',status:'На проверке',ownerScope:'company',
    assignedTo:'Мастер',assignedRole:'мастер',createdById:8,latestReport:report,reports:[report]};
  const closeAiTask=jest.fn().mockResolvedValue({id:21});
  const props={C:{},user:actor,selectedCompanyId:2,closeAiTask};
  const {rerender}=render(<AssignmentsPage {...props} aiTasks={[task]}/>);
  expect(screen.getByRole('button',{name:/На согласование/})).toHaveAttribute('aria-pressed','true');
  fireEvent.click(screen.getByRole('button',{name:'Принять отчёт и закрыть'}));
  await waitFor(()=>expect(closeAiTask).toHaveBeenCalledWith(21,{reportId:31,status:'Закрыто',text:''}));
  // The existing server closes the task without rewriting the report record.
  rerender(<AssignmentsPage {...props} aiTasks={[{...task,status:'Закрыто',closedBy:'Автор',latestReport:report,reports:[report]}]}/>);
  expect(screen.queryByRole('heading',{name:task.title})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:/1 Все$/}));
  expect(screen.getAllByRole('heading',{name:task.title})).toHaveLength(1);
  expect(screen.getByText('Итоговый объём')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Принять отчёт и закрыть'})).not.toBeInTheDocument();
});

test('closing comment remains separate from submitted versions and return reasons, including archive', async () => {
  const actor={id:8,name:'Автор',role:'директор',companyId:2};
  const first={id:30,authorId:9,authorName:'Мастер',text:'Первый объём',status:'Отчет отправлен',
    createdAt:'2026-12-24T08:00:00Z'};
  const returned={id:31,authorId:8,authorName:'Автор',text:'Уточнить размер',status:'На доработке',
    createdAt:'2026-12-24T09:00:00Z'};
  const report={id:32,authorId:9,authorName:'Мастер',text:'Уточнённый объём',status:'Отчет отправлен',
    createdAt:'2026-12-25T21:30:00Z'};
  const task={id:21,companyId:2,title:'Сверка размеров',status:'На проверке',ownerScope:'company',
    assignedTo:'Мастер',assignedRole:'мастер',createdById:8,latestReport:report,reports:[report,returned,first]};
  const closeAiTask=jest.fn().mockResolvedValue({id:21});
  const props={C:{},user:actor,selectedCompanyId:2,closeAiTask};
  const {rerender}=render(<AssignmentsPage {...props} aiTasks={[task]}/>);
  fireEvent.change(screen.getByPlaceholderText('Для возврата укажите, что доработать'),{target:{value:'Проверено по ведомости'}});
  fireEvent.click(screen.getByRole('button',{name:'Принять отчёт и закрыть'}));
  await waitFor(()=>expect(closeAiTask).toHaveBeenCalledWith(21,{reportId:32,status:'Закрыто',text:'Проверено по ведомости'}));
  // Mirrors _report_dict / close_task: an additional closure record and unchanged submitted report.
  const decision={id:33,authorId:8,authorName:'Автор',text:'Проверено по ведомости',status:'Закрытие',
    createdAt:'2026-12-26T07:00:00Z'};
  const closed={...task,status:'Закрыто',closedBy:'Автор',closedAt:'2026-12-26T07:00:00Z',
    latestReport:decision,reports:[decision,report,returned,first],reportsCount:4};
  rerender(<AssignmentsPage {...props} aiTasks={[closed]}/>);
  fireEvent.click(screen.getByRole('button',{name:/1 Все$/}));
  const assertHistory=()=>{
    const history=screen.getByText('История отчетов (3)').closest('details');
    expect(history).toHaveAttribute('open');
    expect(screen.getByText(/Комментарий при закрытии: Автор · № 33/)).toBeVisible();
    expect(screen.getByText('Проверено по ведомости')).toBeVisible();
    expect(within(history).getByText(/Отчет: Мастер · № 32 · 26\.12\.2026/)).toBeVisible();
    expect(within(history).getByText('Уточнённый объём')).toBeVisible();
    expect(within(history).getByText(/Причина возврата: Автор · № 31/)).toBeVisible();
    expect(within(history).getByText('Уточнить размер')).toBeVisible();
    expect(within(history).getByText('Первый объём')).toBeVisible();
    expect(screen.getAllByText('Уточнённый объём')).toHaveLength(1);
    expect(screen.queryByRole('button',{name:'Принять отчёт и закрыть'})).not.toBeInTheDocument();
  };
  assertHistory();
  fireEvent.click(screen.getByRole('button',{name:'Открыть'}));
  expect(screen.getByText('Закрыл')).toBeVisible();
  expect(screen.getByText('26.12.2026')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'В архив'}));
  await waitFor(()=>expect(closeAiTask).toHaveBeenCalledWith(21,{archive:true}));
  rerender(<AssignmentsPage {...props} aiTasks={[{...closed,archivedAt:'2026-12-26T08:00:00Z'}]}/>);
  fireEvent.click(screen.getByRole('button',{name:/1 Архив/}));
  assertHistory();
  fireEvent.click(screen.getByRole('button', {name: 'Открыть'}));
  expect(screen.getByText('В архиве с').nextElementSibling).toHaveTextContent('26.12.2026');
});

test.each([false, true])('даты поручения и просрочка используют один московский день, мобильный вид %s', isMobile => {
  const task = {
    id: 12, companyId: 2, title: 'Осмотр', status: 'Новое', assignedRole: 'прораб',
    createdAt: '2026-12-29T21:05:00Z', dueDate: '2026-12-31T21:01:00Z',
    description: 'Документ от 2026-12-25',
  };
  const view = row => <AssignmentsPage isMobile={isMobile} C={{}} user={{id: 3, role: 'прораб', companyId: 2}}
    aiTasks={[row]} projects={[]} users={[]} />;
  const {rerender} = render(view(task));
  expect(isTaskOverdue(task, '2027-01-01')).toBe(false);
  expect(screen.getByText('до 01.01.2027')).toBeVisible();
  fireEvent.click(screen.getByRole('button', {name: 'Открыть'}));
  expect(screen.getByText('30.12.2026')).toBeVisible();
  expect(screen.getByText('Документ от 2026-12-25')).toBeVisible();
  rerender(view({...task, dueDate: '2027-01-15', createdAt: null}));
  expect(screen.getByText('до 15.01.2027')).toBeVisible();
  expect(screen.getByText('Дата не указана')).toBeVisible();
});

test.each([true, false])('даты источников ИИ видны и доступны для поиска, мобильный вид %s', isMobile => {
  const common = { companyId: 2, status: 'Новое', assignedRole: 'директор' };
  const invoice = 'Накладная: №А-2026-01-15 от 2026-12-29, поставщик: Тест.';
  const journal = 'Записи:\n1. 2026-12-26 — Линия 2026-01-15\n2. 2028-02-29 — Пол\n3. 2026-02-31 — Уточнить';
  const tasks = [
    { ...common, id: 1, title: 'Сверка', description: invoice, systemGenerated: false,
      actionPayload: JSON.stringify({ type: 'invoice_material_review', invoiceDate: '2026-12-29' }) },
    { ...common, id: 2, title: 'Привязка', description: journal, systemGenerated: true,
      actionPayload: { type: 'work_room_link_review' } },
    { ...common, id: 3, title: 'Вручную', description: invoice, actionPayload: '{' },
    { ...common, id: 4, title: 'Напоминание', systemGenerated: true,
      description: '1. 2026-01-10 — произвольный текст' },
  ];
  render(<AssignmentsPage C={{}} isMobile={isMobile} user={{id: 8, role: 'директор', companyId: 2}}
    selectedCompanyId={2} aiTasks={tasks} projects={[]} users={[]}/>);
  expect(screen.getByText('Накладная: №А-2026-01-15 от 29.12.2026, поставщик: Тест.')).toBeVisible();
  expect(screen.getByText(invoice)).toBeVisible();
  expect(screen.queryByText('Привязка')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Показать ИИ-контроль' }));
  expect(screen.getByText('1. 2026-01-10 — произвольный текст')).toBeVisible();
  expect(screen.getByText(/1\. 26\.12\.2026 — Линия 2026-01-15 2\. 29\.02\.2028 — Пол 3\. 2026-02-31 — Уточнить/)).toBeVisible();
  const search = screen.getByPlaceholderText('Поиск по поручениям');
  for (const value of ['26.12.2026', '2026-12-26']) {
    fireEvent.change(search, { target: { value } });
    expect(screen.getByText('Привязка')).toBeVisible();
    expect(screen.queryByText('Сверка')).toBeNull();
  }
  expect(tasks[0].description).toBe(invoice);
  expect(tasks[1].description).toBe(journal);
});
