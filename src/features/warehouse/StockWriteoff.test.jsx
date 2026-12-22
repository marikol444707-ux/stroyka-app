import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import StockWriteoff from './StockWriteoff';

test('списание проверяет причину, количество и обновляет склад после ответа',async()=>{
 const refreshData=jest.fn(),old=global.fetch;
 global.fetch=jest.fn(async()=>({ok:true,json:async()=>({remaining:1,historyId:3})}));
 try {
  render(<StockWriteoff API="/api" companyId={2} stock="main" rows={[{id:5,companyId:2,name:'Тест',quantity:3,unit:'шт'},
    {id:6,companyId:3,name:'Чужой',quantity:3}]} refreshData={refreshData}/>);
  expect(screen.queryByText(/Чужой/)).toBeNull();
  fireEvent.click(screen.getByText('Списание материалов'));
  fireEvent.change(screen.getByLabelText('Остаток для списания'),{target:{value:'5'}});
  fireEvent.change(screen.getByLabelText('Списать количество'),{target:{value:'4'}});
  expect(screen.getByText('Сохранить списание')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Списать количество'),{target:{value:'2'}});
  fireEvent.change(screen.getByLabelText('Причина списания'),{target:{value:'Брак'}});
  fireEvent.click(screen.getByText('Сохранить списание'));
  await waitFor(()=>expect(refreshData).toHaveBeenCalledTimes(1));
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({quantity:2,reason:'Брак',expected:3});
 } finally {global.fetch=old;}
});
test('tracked stock requires a receipt lot',()=>{
 render(<StockWriteoff companyId={2} stock="main" rows={[{id:5,companyId:2,name:'Смесь',quantity:3,unit:'шт',lots:[{id:8,available:3}]}]}/>);
 fireEvent.change(screen.getByLabelText('Остаток для списания'),{target:{value:'5'}});
 expect(screen.getByLabelText('Приходная партия')).toBeInTheDocument();
});

test.each([{}, {ok:false,detail:'Отказ'}, {remaining:1}, {historyId:3,remaining:null}, {historyId:3,remaining:2}])(
  'unconfirmed writeoff keeps the draft and never reports success %j', async result=>{
    const old=global.fetch, refreshData=jest.fn();
    global.fetch=jest.fn(async()=>({ok:true,json:async()=>result}));
    try {
      render(<StockWriteoff API="/api" companyId={2} stock="project" rows={[{id:5,companyId:2,name:'Кабель',quantity:3,unit:'м'}]} refreshData={refreshData}/>);
      fireEvent.click(screen.getByText('Списание материалов'));
      fireEvent.change(screen.getByLabelText('Остаток для списания'),{target:{value:'5'}});
      fireEvent.change(screen.getByLabelText('Списать количество'),{target:{value:'2'}});
      fireEvent.change(screen.getByLabelText('Причина списания'),{target:{value:'Брак'}});
      fireEvent.click(screen.getByText('Сохранить списание'));
      await screen.findByRole('status');
      expect(screen.queryByText(/Списано/)).toBeNull();
      expect(screen.getByLabelText('Списать количество')).toHaveValue(2);
      expect(screen.getByLabelText('Причина списания')).toHaveValue('Брак');
      expect(refreshData).not.toHaveBeenCalled();
    } finally {global.fetch=old;}
  });
