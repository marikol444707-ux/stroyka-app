import {fireEvent,render,screen} from '@testing-library/react';
import WarehouseOperationsPanel from './WarehouseOperationsPanel';

test('сервер отклонил создание сверки',async()=>{
  const before=global.fetch;
  try{
    const select=jest.fn();
    global.fetch=jest.fn().mockResolvedValue({ok:false,status:409,json:async()=>({detail:'Нужна новая сверка'})});
    render(<WarehouseOperationsPanel C={{}} warehouseTab="inventory" showForm user={{name:'User'}} projects={[]}
      newInventory={{date:'2026-01-01',project:'Object'}} inventory={[]} setSelectedInventory={select} setShowForm={jest.fn()} refreshData={jest.fn()}/>);
    fireEvent.click(screen.getByText('Создать'));
    expect(await screen.findByText('Нужна новая сверка')).toBeInTheDocument();
    expect(select).not.toHaveBeenCalled();
  }finally{global.fetch=before;}
});
