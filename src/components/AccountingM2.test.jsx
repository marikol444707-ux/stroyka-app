import {act,fireEvent,render,screen,within} from '@testing-library/react';
import AccountingDocumentsPanel from './AccountingDocumentsPanel';

test.each([false,true])('М-2 uses the selected company directory and cancels on project change (%s)',async switched=>{
  const buildM2Content=jest.fn(()=>'<p>Тест</p>');
  const supplier={id:1,companyId:2,name:'Поставка'};
  const employee={id:2,companyId:2,name:'Иван'};
  const other={id:3,companyId:3,name:'Другая компания'};
  const props={C:{},accountingDocProject:'Школа',staff:[employee,other],suppliers:[supplier,other],
    projectPlanDone:()=>({plan:0,done:0}),materialControlSummaryForProject:()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]}),
    projectPayments:[],interimActs:[],buildM2Content,showPreview:jest.fn(),badge:()=>({})};
  const view=id=><><AccountingDocumentsPanel {...props} projects={[{id,companyId:2,name:'Школа'}]}/></>;
  const {rerender}=render(view(11));
  const group=screen.queryByText('Материалы и учёт');
  if(group) fireEvent.click(group);
  fireEvent.click(screen.getByRole('button',{name:/^М-2(?!9)/}));
  const modal=within(screen.getByRole('region',{name:'Черновик доверенности М-2'}));
  expect(modal.queryByText(/Другая компания/)).not.toBeInTheDocument();
  fireEvent.change(modal.getByLabelText('Поставщик М-2'),{target:{value:'1'}});
  fireEvent.change(modal.getByLabelText('Сотрудник М-2'),{target:{value:'2'}});
  fireEvent.change(modal.getByLabelText('Паспорт получателя М-2'),{target:{value:'0000 000000'}});
  const preview=modal.getByRole('button',{name:'Предпросмотр М-2'});
  expect(preview).toBeDisabled();
  fireEvent.change(modal.getByLabelText('Наименование 1'),{target:{value:'Цемент'}});
  fireEvent.change(modal.getByLabelText('Ед. изм. 1'),{target:{value:'кг'}});
  fireEvent.change(modal.getByLabelText('Количество 1'),{target:{value:'50'}});
  expect(preview).toBeEnabled();
  if(switched) {
    rerender(view(12));
    expect(screen.queryByRole('region',{name:'Черновик доверенности М-2'})).not.toBeInTheDocument();
    expect(buildM2Content).not.toHaveBeenCalled();
  } else {
    await act(async()=>fireEvent.click(preview));
    expect(buildM2Content).toHaveBeenCalledWith(supplier,[{name:'Цемент',unit:'кг',quantity:'50',qtyText:''}],'Школа','Иван','0000 000000');
  }
});
