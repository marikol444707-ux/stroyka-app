import {render, screen} from '@testing-library/react';
import WarehouseHistoryPanel from './WarehouseHistoryPanel';
import WarehouseMainStockPanel from './WarehouseMainStockPanel';
import ToolsWorkspace from '../features/tool-custody/ToolsWorkspace';
const props={user:{role:'кладовщик'},C:{success:'green',danger:'red'},matchSearch:()=>true, badge:color=>({color}),listSearch:''};
test.each([false,true])('storekeeper quantities, no money, mobile %p',mobile=>{
  render(<WarehouseMainStockPanel {...props} isMobile={mobile} warehouseMain={[{id:1,name:'Материал',quantity:2,unit:'шт'}]}/>);
  expect(screen.getByText('Материал')).toBeInTheDocument();
  expect(screen.queryByText(/Цена|Сумма|₽/)).toBeNull();
});
test('tool list has empty state and no cost',()=>{
  const {rerender}=render(<ToolsWorkspace {...props} tools={[]}/>);
  expect(screen.getByText(/Инструментов пока нет/)).toBeInTheDocument();
  rerender(<ToolsWorkspace {...props} tools={[{id:1,name:'Тестовый инструмент'}]}/>);
  expect(screen.queryByText(/₽/)).toBeNull();
});
test('author, Moscow timestamp and transfer direction',()=>{
  render(<WarehouseHistoryPanel {...props} history={[{id:1,material:'Материал',issuedBy:'Сотрудник',dateTime:'2026-12-12T22:10:00Z',type:'перемещение: приход'}]}/>);
  expect(screen.getAllByText(/Сотрудник/).length).toBeGreaterThan(0);
  expect(screen.getByText(/13.12.2026.*01:10/)).toBeInTheDocument();
  expect(screen.getByText('перемещение: приход').style.color).toBe('green');
});
