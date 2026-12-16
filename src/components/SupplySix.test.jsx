import {fireEvent,render,screen} from '@testing-library/react';
import SupplyRequestsList from './SupplyRequestsList';
import SupplyHeaderTabs from './SupplyHeaderTabs';
import {supplyTaskNotifications} from '../features/notifications/supplyTaskNotifications';

test('not empty while loading',()=>{
  const {rerender}=render(<SupplyRequestsList C={{}} list={[]} loading/>);
  expect(screen.queryByText('Заявок нет')).toBeNull();
  rerender(<SupplyRequestsList C={{}} list={[]} loading={false}/>);
  expect(screen.getByText('Заявок нет')).toBeInTheDocument();
});
test('no unused creation on all tab without a form handler',()=>{
  render(<SupplyHeaderTabs C={{}} tabs={[]} curTab="all" canCreate Plus={()=>null}/>);
  expect(screen.queryByText('Новая заявка')).toBeNull();
});
test('all requests opens the connected form only for a creator',()=>{
  const setShowSupplyForm=jest.fn();
  const props={C:{},tabs:[],curTab:'all',showSupplyForm:false,setShowSupplyForm};
  const {rerender}=render(<SupplyHeaderTabs {...props} canCreate/>);
  fireEvent.click(screen.getByRole('button',{name:'Новая заявка'}));
  expect(setShowSupplyForm).toHaveBeenCalledWith(true);
  rerender(<SupplyHeaderTabs {...props} canCreate={false}/>);
  expect(screen.queryByText('Новая заявка')).toBeNull();
});
test.each(['директор','зам_директора','прораб'])('outside notifications for %s',role=>{
  const notes=supplyTaskNotifications([{id:6,companyId:2,status:'Новая',outsideEstimate:true}],{id:10},
    {mode:'company',selectedCompanyId:2,selectedCompany:{role,companyId:2}});
  expect(notes).toHaveLength(role==='директор'?1:0);
  if(notes.length) expect(notes[0].text).toContain('вне сметы');
});

test('request card uses the creation timestamp and director sees cancellation',()=>{
  render(<SupplyRequestsList C={{}} card={{}} badge={()=>({})} supplyCollapsedProjects={{}} statusColors={()=>[]}
    user={{name:'Директор',role:'директор',id:1}} parseSupplyItems={()=>[]} renderSupplyRequestOrigin={()=>null} supplyRequestOrigin={()=>null}
    supplierOffers={[]} list={[{id:5,companyId:2,project:'Тест',date:'2026-12-13',createdAt:'2026-12-13T23:17:24Z',status:'Утверждена'}]}/>);
  expect(screen.getByText(/14.12.2026, 02:17/)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Отменить заявку'})).toBeInTheDocument();
});

test.each([['зам_директора',true],['кладовщик',false],['снабженец',false]])('combining follows selected role %s',(role,allowed)=>{
  const list=[1,2].map(id=>({id,companyId:2,projectId:1,project:'Тест',requestedByRole:'мастер',status:'Новая'}));
  render(<SupplyRequestsList C={{}} card={{}} badge={()=>({})} supplyCollapsedProjects={{}} statusColors={()=>[]}
    companyContext={{mode:'company',selectedCompanyId:2,selectedCompany:{role}}}
    user={{name:'Иван',role:'прораб',id:4}} parseSupplyItems={()=>[]} renderSupplyRequestOrigin={()=>null} supplyRequestOrigin={()=>null}
    supplierOffers={[]} list={list}/>);
  expect(Boolean(screen.queryByText('Общая заявка мастеров'))).toBe(allowed);
});
