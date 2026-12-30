import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import RequestKpModal from './RequestKpModal';

it('keeps distinct supplier IDs and changes selection only on an explicit checkbox action', async () => {
  const send = jest.fn().mockResolvedValue({error:'Проверьте повторяющиеся материалы'});
  function Fixture() {
    const [ids, setIds] = React.useState([]);
    return <RequestKpModal showRequestKpModal={7} setShowRequestKpModal={jest.fn()}
      C={{}} card={{}} btnG={{}} btnO={{}} badge={() => ({})}
      supplyRequests={[{id:7}]} parseSupplyItems={() => [{materialName:'Труба',quantity:2,unit:'м'}]} renderSupplyRequestOrigin={() => null}
      suggestedSuppliers={{ suppliers: [
        { id: 1, name: 'Первый', email: 'same@example.test', aiRecommend: true },
        { id: 2, name: 'Второй', email: 'same@example.test', aiRecommend: true },
      ] }} selectedSupplierIds={ids} setSelectedSupplierIds={setIds} sendKpRequest={send} />;
  }
  render(<Fixture />);
  expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  expect(screen.getByRole('checkbox', {name:/ответить по email без аккаунта/})).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Отправить (0)' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Второй' }));
  expect(screen.getByRole('checkbox', { name: 'Второй' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Первый' })).not.toBeChecked();
  expect(send).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Ответить на КП до (МСК)'),{target:{value:'2000-01-01T14:00'}});
  expect(screen.getByRole('button',{name:'Отправить (1)'})).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Ответить на КП до (МСК)'),{target:{value:'2099-09-21T14:00'}});
  fireEvent.click(screen.getByRole('button', { name: 'Отправить (1)' }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith('2099-09-21T14:00:00+03:00', {'2':[0]});
  expect(await screen.findByText('Проверьте повторяющиеся материалы')).toBeInTheDocument();
});

it('requests guest email access only for the chosen supplier and positions', async () => {
  const send = jest.fn().mockResolvedValue({error:'Тест завершён'});
  render(<RequestKpModal showRequestKpModal={7} setShowRequestKpModal={jest.fn()}
    C={{}} card={{}} btnG={{}} btnO={{}} badge={() => null}
    supplyRequests={[{id:7}]} parseSupplyItems={() => [{materialName:'Труба', quantity:2, unit:'м'}]}
    renderSupplyRequestOrigin={() => null} suggestedSuppliers={{suppliers:[{id:2, name:'Завод'}]}}
    selectedSupplierIds={[2]} setSelectedSupplierIds={jest.fn()} sendKpRequest={send} />);
  fireEvent.click(screen.getByRole('checkbox', {name:/ответить по email без аккаунта/}));
  fireEvent.click(screen.getByRole('button', {name:'Отправить (1)'}));
  expect(send).toHaveBeenCalledWith(expect.any(String), {'2':[0]}, undefined, true);
  expect(await screen.findByText('Тест завершён')).toBeInTheDocument();
});

it('sends different overlapping item sets to suppliers and blocks empty sets', () => {
  const send=jest.fn();
  const items=[{materialName:'Труба',quantity:2,unit:'м'},{materialName:'Крепёж',quantity:5,unit:'шт'}];
  render(<RequestKpModal showRequestKpModal={7} setShowRequestKpModal={jest.fn()} C={{}} card={{}} btnG={{}} btnO={{}} badge={()=>({})}
    supplyRequests={[{id:7}]} parseSupplyItems={()=>items} renderSupplyRequestOrigin={()=>null}
    suggestedSuppliers={{suppliers:[{id:1,name:'Первый'},{id:2,name:'Второй'}]}} selectedSupplierIds={[1,2]} setSelectedSupplierIds={jest.fn()} sendKpRequest={send}/>);
  fireEvent.click(screen.getByRole('checkbox',{name:'Первый: Крепёж'}));
  fireEvent.click(screen.getByRole('checkbox',{name:'Первый: Труба'}));
  expect(screen.getByRole('button',{name:'Отправить (2)'})).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox',{name:'Первый: Труба'}));
  fireEvent.click(screen.getByRole('button',{name:'Отправить (2)'}));
  expect(send).toHaveBeenCalledWith(expect.any(String),{'1':[0],'2':[0,1]});
});

it('selects every supplier of exactly the request category and waits for send',()=>{
  const send=jest.fn();
  function Form(){
    const [ids,setIds]=React.useState([]);
    return <RequestKpModal showRequestKpModal={7} setShowRequestKpModal={jest.fn()}
      C={{}} card={{}} btnG={{}} btnO={{}} badge={()=>({})} supplyRequests={[{id:7}]}
      parseSupplyItems={()=>[{materialName:'Материал',quantity:1,unit:'шт'}]} renderSupplyRequestOrigin={()=>null}
      suggestedSuppliers={{requestId:7,category:' Кабель ',suppliers:[
        {id:11,name:'А',category:'КАБЕЛЬ'},{id:12,name:'Б',category:'кабель'},
        {id:13,name:'В',category:'Кабель'},{id:14,name:'Г',category:'Кабельные лотки'},
      ]}} selectedSupplierIds={ids} setSelectedSupplierIds={setIds} sendKpRequest={send}/>;
  }
  render(<Form/>);
  fireEvent.click(screen.getByRole('button',{name:/Выбрать всех.*Кабель.*3/}));
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByRole('checkbox',{name:'Г'})).not.toBeChecked();
  fireEvent.click(screen.getByRole('button',{name:'Отправить (3)'}));
  expect(send).toHaveBeenCalledWith(expect.any(String),{'11':[0],'12':[0],'13':[0]});
});

it('allows explicit attribution to a manually chosen supplier without preselection',async()=>{
  const origin={requestId:7,supplierId:2,name:'Завод',companyId:20,ticket:'t'};
  const send=jest.fn(async()=>({error:'Тест завершён'}));
  render(<RequestKpModal showRequestKpModal={7} setShowRequestKpModal={jest.fn()}
    C={{}} card={{}} btnG={{}} btnO={{}} badge={()=>null}
    supplyRequests={[{id:7}]} parseSupplyItems={()=>[{materialName:'Бетон',quantity:2,unit:'м³'}]}
    renderSupplyRequestOrigin={()=>null} suggestedSuppliers={{suppliers:[{id:2,name:'Завод'}],marketingSource:origin}}
    selectedSupplierIds={[2]} setSelectedSupplierIds={jest.fn()} sendKpRequest={send}/>);
  const consent=screen.getByLabelText(/Учесть запрос/);
  expect(consent).not.toBeChecked();
  fireEvent.click(consent);
  expect(send).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Ответить на КП до (МСК)'),{target:{value:'2099-09-21T14:00'}});
  fireEvent.click(screen.getByRole('button',{name:'Отправить (1)'}));
  await screen.findByText('Тест завершён');
  expect(send.mock.calls[0][2]).toBe(origin);
});

it('clears the obsolete selection when the merged card disappears and never selects its replacement', () => {
  const send = jest.fn();
  function Fixture({ suppliers }) {
    const [ids, setIds] = React.useState([]);
    return <RequestKpModal showRequestKpModal={7} setShowRequestKpModal={jest.fn()}
      C={{}} card={{}} btnG={{}} btnO={{}} badge={() => ({})} supplyRequests={[{ id: 7 }]}
      parseSupplyItems={() => [{ materialName: 'Провод', quantity: 2, unit: 'м' }]} renderSupplyRequestOrigin={() => null}
      suggestedSuppliers={{ requestId: 7, suppliers }} selectedSupplierIds={ids}
      setSelectedSupplierIds={setIds} sendKpRequest={send} />;
  }
  const { rerender } = render(<Fixture suppliers={[{ id: 11, name: 'Архив' }]} />);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Архив' }));
  expect(screen.getByRole('button', { name: 'Отправить (1)' })).toBeEnabled();
  rerender(<Fixture suppliers={[]} />);
  expect(screen.getByRole('button', { name: 'Отправить (0)' })).toBeDisabled();
  expect(screen.getByText(/Нет доступных поставщиков для запроса КП/)).toBeVisible();
  rerender(<Fixture suppliers={[{ id: 10, name: 'Завод' }]} />);
  expect(screen.getByRole('checkbox', { name: 'Завод' })).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Завод' }));
  rerender(<Fixture suppliers={[{ id: 10, name: 'Завод', alreadyRequested: true }]} />);
  expect(screen.getByRole('checkbox', { name: 'Завод' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Отправить (0)' })).toBeDisabled();
  expect(send).not.toHaveBeenCalled();
});
