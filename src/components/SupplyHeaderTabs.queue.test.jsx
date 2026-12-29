import {fireEvent, render, screen} from '@testing-library/react';
import SupplyHeaderTabs from './SupplyHeaderTabs';

const tabs = ids => ids.map(id => ({id, label:{mine:'Мои заявки', all:'Все', approved:'Утверждённые',
  inbox:'Входящие', deliveries:'Поставки'}[id]}));

test.each(['снабженец','кладовщик'])('подсказка относится к выбранной очереди — %s', role => {
  const actions = {setSupplyTab:jest.fn(), setShowForm:jest.fn(), setShowSupplyForm:jest.fn()};
  const view = curTab => <SupplyHeaderTabs C={{}} role={role} tabs={tabs(['approved','all','deliveries'])}
    curTab={curTab} canCreate {...actions}/>;
  const {rerender} = render(view('approved'));
  expect(screen.getByText(/Только утверждённые заявки/)).toHaveTextContent('«Все»');
  for (const button of screen.getAllByRole('button')) expect(button).toHaveStyle({minHeight:'44px'});
  fireEvent.click(screen.getByRole('button',{name:'Все'}));
  expect(actions.setSupplyTab).toHaveBeenCalledWith('all');
  expect(actions.setShowSupplyForm).toHaveBeenCalledWith(false);
  rerender(view('all'));
  expect(screen.getByText('Заявки на всех этапах')).toBeInTheDocument();
  expect(screen.queryByText(/Только утверждённые заявки/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Все'}));
  expect(actions.setSupplyTab).toHaveBeenCalledTimes(1);
  rerender(view('deliveries'));
  expect(screen.queryByText('Заявки на всех этапах')).toBeNull();
  expect(screen.queryByRole('group',{name:'Очереди заявок'})).toBeNull();
});

test.each([
  ['прораб','inbox','Новые заявки на подтверждение'],
  ['директор','inbox','Новые заявки и заявки, подтверждённые прорабом'],
  ['зам_директора','all','Заявки на всех этапах'],
  ['бухгалтер','all','Заявки на всех этапах'],
  ['главный_инженер','all','Заявки на всех этапах'],
  ['мастер','mine','Ваши заявки на материалы'],
  ['бригадир','mine','Ваши заявки на материалы'],
  ['субподрядчик','mine','Ваши заявки на материалы'],
])('единственная очередь без лишней навигации — %s', (role,curTab,text) => {
  render(<SupplyHeaderTabs C={{}} role={role} isLeadership={role.includes('директор')}
    tabs={tabs([curTab])} curTab={curTab}/>);
  expect(screen.getByText(text)).toBeVisible();
  expect(screen.queryByText(/«Все»/)).toBeNull();
  expect(screen.queryByRole('group')).toBeNull();
  expect(screen.queryByRole('button',{name:'Новая заявка'})).toBeNull();
});

test('подсказка не отправляет к недоступной вкладке', () => {
  render(<SupplyHeaderTabs C={{}} role="снабженец" tabs={tabs(['approved'])} curTab="approved"/>);
  expect(screen.getByText('Только утверждённые заявки')).toBeVisible();
  expect(screen.queryByText(/«Все»/)).toBeNull();
});
