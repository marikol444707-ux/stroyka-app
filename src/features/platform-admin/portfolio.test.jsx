import { fireEvent, render, screen, within } from '@testing-library/react';
import { CompanyFinder } from './OwnerWorkspace';
import { getPortfolio, billingLabel } from './portfolio';
import { useState } from 'react';

const known = {active:true,plan:'starter',billing_state:{label:'Активна',level:'success'}};
const companies = [
  {id:1,...known,name:'System',platform_account_id:1},
  {id:21,...known,name:'Строй',platform_account_id:2,platform_account_name:'Группа',ai_feature_state:'enabled'},
  {id:22,...known,name:'Строй',platform_account_id:2,platform_account_name:'Группа',ai_feature_state:'disabled',
    payment_access:{readOnly:true}},
  {id:23,...known,name:'Вторая',platform_account_id:3,platform_account_name:'Группа',ai_feature_state:'unknown'},
  {id:24,...known,name:'Без аккаунта'},
  {id:25,...known,name:'Учебная',is_demo:true,platform_account_id:5,ai_feature_state:'enabled'},
];

test('counts accounts by stable IDs, excludes system and sample companies, reports unknown switches',()=>{
  expect(getPortfolio(companies).totals).toEqual({clients:2,companies:4,attention:2,aiEnabled:1,aiUnknown:2});
  expect(getPortfolio(companies,{account:'2'}).matches.map(c=>c.id)).toEqual([21,22]);
  expect(getPortfolio(companies,{filter:'attention'}).matches.map(c=>c.id)).toEqual([22,24]);
  expect(getPortfolio(companies,{filter:'ai_off'}).matches.map(c=>c.id)).toEqual([22,23,24]);
  expect(billingLabel(companies[2])).toBe('Только просмотр');
});

function Screen({data=companies,available=true}) {
  const [selectedId,choose] = useState(null);
  return <CompanyFinder companies={data} available={available} selectedId={selectedId} choose={choose}
    tariffById={{starter:{name:'Старт'}}} actions={{directory:jest.fn(),history:jest.fn(),features:jest.fn()}}/>;
}
test('one filtered list selects the exact company and displays the stored AI switch without an edit control',()=>{
  render(<Screen/>);
  fireEvent.change(screen.getByLabelText('Клиентский аккаунт'),{target:{value:'2'}});
  fireEvent.change(screen.getByLabelText('Состояние'),{target:{value:'attention'}});
  expect(screen.queryByRole('button',{name:/ID 21/})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:/ID 22/}));
  expect(screen.getByText('Настройка компании. Изменяет директор. Подключение L-Core отдельно.')).toBeInTheDocument();
  expect(screen.getByText('Только просмотр')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/Включить ИИ/})).toBeNull();
  fireEvent.click(screen.getByText('Закрыть карточку'));
  expect(screen.getByRole('button',{name:/ID 22/})).toBeInTheDocument();
});
test('portfolio list matches commercial summary and hides system company',()=>{
  render(<Screen/>);
  expect(screen.getByLabelText('Сводка клиентов')).toHaveTextContent('2');
  expect(screen.getByText('Найдено организаций · 4')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/ID 1$/})).toBeNull();
  expect(screen.queryByRole('button',{name:/ID 25/})).toBeNull();
});
test('registry unavailable does not show zero counts or stale company',()=>{
  render(<Screen available={false}/>);
  expect(screen.getByText('Реестр компаний пока недоступен')).toBeInTheDocument();
  expect(screen.queryByLabelText('Сводка клиентов')).toBeNull();
  expect(screen.queryByRole('button',{name:/ID 21/})).toBeNull();
});
test('uses one paginated list for fifty companies and keeps search across pages',()=>{
  const data=Array.from({length:50},(_,i)=>({...known,id:100+i,name:'Общество '+i,platform_account_id:2}));
  render(<Screen data={data}/>);
  expect(screen.getByText('Найдено организаций · 50')).toBeInTheDocument();
  expect(screen.getAllByRole('button',{name:/ИНН не указан/})).toHaveLength(12);
  fireEvent.click(screen.getByText('Далее'));
  expect(screen.getByText('2 из 5')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'149'}});
  expect(screen.getByRole('button',{name:/ID 149/})).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/ID 112/})).toBeNull();
});
