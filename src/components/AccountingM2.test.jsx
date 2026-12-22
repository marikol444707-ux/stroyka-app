import {act,fireEvent,render,screen,within} from '@testing-library/react';
import AccountingDocumentsPanel from './AccountingDocumentsPanel';
import ActionDialogHost from './common/ActionDialogHost';

test.each([false,true])('М-2 uses the selected company directory and cancels on project change (%s)',async switched=>{
  const buildM2Content=jest.fn(()=>'<p>Тест</p>');
  const supplier={id:1,companyId:2,name:'Поставка'};
  const employee={id:2,companyId:2,name:'Иван'};
  const other={id:3,companyId:3,name:'Другая компания'};
  const props={C:{},accountingDocProject:'Школа',staff:[employee,other],suppliers:[supplier,other],
    projectPlanDone:()=>({plan:0,done:0}),materialControlSummaryForProject:()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]}),
    projectPayments:[],interimActs:[],buildM2Content,showPreview:jest.fn(),badge:()=>({})};
  const view=id=><><AccountingDocumentsPanel {...props} projects={[{id,companyId:2,name:'Школа'}]}/><ActionDialogHost/></>;
  const {rerender}=render(view(11));
  const group=screen.queryByText('Материалы и учёт');
  if(group) fireEvent.click(group);
  fireEvent.click(screen.getByRole('button',{name:/^М-2(?!9)/}));
  const modal=within(screen.getByRole('dialog',{name:'Доверенность М-2'}));
  expect(modal.queryByText(/Другая компания/)).not.toBeInTheDocument();
  fireEvent.change(modal.getByLabelText('Поставщик'),{target:{value:'1'}});
  fireEvent.change(modal.getByLabelText('Сотрудник'),{target:{value:'2'}});
  fireEvent.change(modal.getByLabelText(/Серия и номер/),{target:{value:'0000 000000'}});
  if(switched) rerender(view(12));
  await act(async()=>fireEvent.click(modal.getByText('Предпросмотр')));
  if(switched) expect(buildM2Content).not.toHaveBeenCalled();
  else expect(buildM2Content).toHaveBeenCalledWith(supplier,[],'Школа','Иван','0000 000000');
});
