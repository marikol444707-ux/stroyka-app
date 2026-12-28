import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import InventoryFormButtons from './InventoryFormButtons';

const context={mode:'company',selectedCompanyId:5};
const legacy={id:41,company_id:5,status:'Открыта'};
const modern={inventory:{id:41,company:{id:5,fullName:'Фиксированная организация',okpo:'00123456'},state:'draft',status:'Черновик'},
  rows:[{kind:'material',name:'Кабель',expected:'2',actual:'1'}]};
const previous=global.fetch;
afterEach(()=>{global.fetch=previous});

test('кнопка старого экрана запрашивает настоящий тип ведомости и снимок компании',async()=>{
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>modern}));
  const showPreview=jest.fn();
  render(<InventoryFormButtons API="/api" companyContext={context} inventoryId={41} legacy={legacy} showPreview={showPreview}/>);
  fireEvent.click(screen.getByRole('button',{name:'ИНВ-3 · Опись'}));
  await waitFor(()=>expect(showPreview).toHaveBeenCalledTimes(1));
  expect(global.fetch).toHaveBeenCalledWith('/api/inventory/41/reconciliation',expect.objectContaining({
    headers:{'X-Company-Mode':'company','X-Company-Id':'5'}}));
  expect(showPreview.mock.calls[0][0]).toContain('Фиксированная организация');
  expect(showPreview.mock.calls[0][0]).toContain('00123456');
  expect(showPreview.mock.calls[0][0]).not.toContain('Прежняя ведомость');
});

test('чужая ведомость не печатается',async()=>{
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({...modern,inventory:{...modern.inventory,company:{id:6}}})}));
  const showPreview=jest.fn();
  render(<InventoryFormButtons API="/api" companyContext={context} inventoryId={41} legacy={legacy} showPreview={showPreview}/>);
  fireEvent.click(screen.getByRole('button',{name:'ИНВ-19 · Расхождения'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Проверьте выбранную компанию');
  expect(showPreview).not.toHaveBeenCalled();
});
