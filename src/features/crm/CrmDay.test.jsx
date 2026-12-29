import React from 'react';
import {fireEvent, render, screen, within, waitFor} from '@testing-library/react';
import { ROLES } from '../../constants/roles';
import { useAppNavigationRuntime } from '../navigation/appNavigationRuntime';
import AppSecondaryPages from '../../components/AppSecondaryPages';
import * as ui from '../../constants/uiTheme';
import {CRM_STAGES} from '../../constants/catalogs';
import { businessDate } from '../../utils/moscowTime';

jest.mock('../../app/lazyComponents', () => ({CrmPage: require('./CrmPage').default}));
const today = businessDate();
const manager = 'менеджер_crm';
const companyContext = {mode:'company', selectedCompanyId:7, selectedCompany:{companyId:7,role:manager}};
const leads = [
  {id:1, name:'Офис А', stage:'Новый', nextContactAt:today},
  {id:2, name:'Офис Б', stage:'Договор', nextTaskDueDate:'2001-01-03', openTasksCount:2},
  {id:3, name:'Дом', nextTaskDueDate:today},
  {id:4, name:'Архив', stage:'Отказ', nextContactAt:today},
];
const props = (state={}, actions={}, isMobile=true) => ({
  activePage:'crm', ui:{...ui,API:'',isMobile}, constants:{CRM_STAGES},
  state:{user:{role:manager},companyContext,leads,newLead:{},...state},
  actions:{canAccess:key=>key==='crm',setNewLead:jest.fn(),setShowForm:jest.fn(),setEditingItem:jest.fn(),...actions},
});
const button = name => screen.getByRole('button',{name});
const queue = () => within(screen.getByRole('region',{name:'Колонки воронки CRM'}));

test.each([false,true])('переключает очереди с сохранением поиска, mobile=%s', mobile => {
  render(<AppSecondaryPages {...props({}, {}, mobile)}/>);
  expect(screen.queryByRole('tab',{name:'Заказчики'})).toBeNull();
  fireEvent.click(button('2 На сегодня'));
  expect(queue().queryByText('Архив')).toBeNull();
  expect(queue().getByText('Дом')).toBeVisible();
  for (const name of ['Тип заявки', 'Источник', 'Ответственный', 'Состояние заявки']) {
    expect(screen.getByRole('combobox', {name})).toBeEnabled();
  }
  fireEvent.change(screen.getByRole('textbox', {name:'Поиск заявок'}),{target:{value:'Офис'}});
  expect(button('1 На сегодня')).toHaveAttribute('aria-pressed','true');
  fireEvent.click(button('1 Просрочено'));
  expect(queue().getByText('Офис Б')).toBeVisible();
  expect(queue().queryByText('Офис А')).toBeNull();
  fireEvent.click(button('1 С задачами'));
  expect(queue().getByText('Офис Б')).toBeVisible();
  fireEvent.click(button('1 Новые'));
  expect(queue().getByText('Офис А')).toBeVisible();
  fireEvent.click(button('1 Новые'));
  expect(queue().getByText('Офис Б')).toBeVisible();
  expect(queue().queryByText('Дом')).toBeNull();
  fireEvent.click(button('Сброс'));
  expect(queue().getByText('Дом')).toBeVisible();
});
test('при смене компании или прав не оставляет рабочий блок менеджера', () => {
  const {rerender} = render(<AppSecondaryPages {...props()}/>);
  expect(screen.getByText('Обращения клиентов')).toBeVisible();
  for (const patch of [{loading:true},{mode:'all'},{selectedCompanyId:8},
    {selectedCompany:{companyId:7,role:'директор'}},{selectedCompany:{companyId:7,role:manager,active:false}}]) {
    rerender(<AppSecondaryPages {...props({companyContext:{...companyContext,...patch}})}/>);
    expect(screen.queryByText('Обращения клиентов')).toBeNull();
  }
  rerender(<AppSecondaryPages {...props({}, {canAccess:()=>false})}/>);
  expect(screen.queryByText('Обращения клиентов')).toBeNull();
});
test('возвращает из возможных заказов к очереди и открывает заявку по уведомлению', async () => {
  const previous = global.fetch;
  global.fetch = jest.fn(async () => ({ok:true,json:async()=>({allowed:false})}));
  try {
    const p = props();
    const {rerender} = render(<AppSecondaryPages {...p}/>);
    fireEvent.click(button('Возможные заказы'));
    fireEvent.click(button('2 На сегодня'));
    expect(queue().getByText('Офис А')).toBeVisible();
    fireEvent.click(button('Возможные заказы'));
    window.sessionStorage.setItem('stroykaOpenCrmLead','2');
    rerender(<AppSecondaryPages {...p} state={{...p.state,leads:[...leads]}}/>);
    await waitFor(()=>expect(p.actions.setEditingItem).toHaveBeenCalledWith(leads[1]));
    expect(p.actions.setShowForm).toHaveBeenCalledWith(true);
    expect(button('Обращения')).toHaveAttribute('aria-pressed','true');
  } finally {
    global.fetch = previous;
    window.sessionStorage.removeItem('stroykaOpenCrmLead');
  }
});

test.each([true,false])('открывает новую заявку из возможных заказов без отправки, showForm=%s', showForm => {
  const previous = global.fetch;
  global.fetch = jest.fn(async () => ({ok:true,json:async()=>({allowed:false})}));
  try {
    const p = props({showForm, newLead:{name:'Демо'}, editingItem: showForm ? leads[0] : null});
    render(<AppSecondaryPages {...p}/>);
    fireEvent.click(button('Возможные заказы'));
    fireEvent.click(button('Новая заявка'));
    expect(p.actions.setShowForm).toHaveBeenCalledWith(true);
    expect(p.actions.setEditingItem).toHaveBeenCalledWith(null);
    expect(button('Обращения')).toHaveAttribute('aria-pressed','true');
    expect(global.fetch.mock.calls.every(([,opts]) => !opts?.method || opts.method === 'GET')).toBe(true);
  } finally {
    global.fetch = previous;
  }
});

function ManagerEntry({context = companyContext, destination, roles = ROLES}) {
  const [page, setActivePage] = React.useState('dashboard');
  const p = props({companyContext:context, user:{id:8, role:manager}});
  React.useEffect(() => {
    if (destination) setActivePage(destination);
  }, [destination]);
  useAppNavigationRuntime({ROLES:roles, state:p.state, actions:{setActivePage}});
  return page === 'crm' ? <AppSecondaryPages {...p}/> : <span>{page}</span>;
}

test('показывает очередь менеджера после подтверждения компании', () => {
  const {rerender} = render(<ManagerEntry context={{...companyContext, loading:true}}/>);
  expect(screen.getByText('dashboard')).toBeVisible();
  rerender(<ManagerEntry/>);
  expect(screen.getByText('Обращения клиентов')).toBeVisible();
  expect(queue().getByText('Офис А')).toBeVisible();
});

test.each(['companychat','site'])('вход по ссылке на %s сохраняет назначение', destination => {
  render(<ManagerEntry destination={destination}/>);
  expect(screen.getByText(destination)).toBeVisible();
});

test('не открывает CRM при ошибке, несовпадении компании или отсутствии доступа', () => {
  const {rerender} = render(<ManagerEntry context={{...companyContext,error:'Ошибка'}}/>);
  expect(screen.getByText('dashboard')).toBeVisible();
  rerender(<ManagerEntry context={{...companyContext,selectedCompanyId:8}}/>);
  expect(screen.getByText('dashboard')).toBeVisible();
  rerender(<ManagerEntry roles={{[manager]:['site']}}/>);
  expect(screen.getByText('dashboard')).toBeVisible();
});
