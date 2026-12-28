import {fireEvent, render, screen} from '@testing-library/react';
import PreviewModal from './PreviewModal';
import {buildLocalEstimateDraft} from '../features/estimates/localEstimateDraft';

const ctx = {mode:'company', selectedCompanyId:2, selectedCompany:{companyId:2,role:'директор'}};
const content = buildLocalEstimateDraft({companyContext:ctx, projects:[{id:1,companyId:2,name:'Лицей'}],
  estimate:{id:5,projectId:1,companyId:2,smetaType:'Заказчик',sectionsLoaded:true,
    sections:[{name:'Работы',items:[{name:'Монтаж',quantity:1,priceWork:100.25,unit:'шт'}]}]}});
test('local estimate preview prints and offers guarded PDF/XLSX; scope or role change invalidates it',()=>{
  const print=jest.fn(), close=jest.fn();
  const view=render(<PreviewModal title="ЛСР" content={content} companyContext={ctx} onPrint={print} onClose={close}/>);
  expect(screen.getByRole('region',{name:/горизонтальная прокрутка/})).toContainElement(screen.getByText('Монтаж'));
  expect(screen.getByRole('button',{name:'Скачать PDF'})).toBeEnabled();
  expect(screen.getByRole('button',{name:'Скачать XLSX'})).toBeEnabled();
  fireEvent.click(screen.getByRole('button',{name:'Распечатать'}));
  expect(print).toHaveBeenCalledWith(expect.stringContaining('100,25 ₽'));
  view.rerender(<PreviewModal title="ЛСР" content={content}
    companyContext={{...ctx,selectedCompany:{...ctx.selectedCompany,role:'прораб'}}} onPrint={print} onClose={close}/>);
  expect(screen.queryByText('Монтаж')).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Скачать PDF'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Распечатать'})).toBeDisabled();
  view.rerender(<PreviewModal title="ЛСР" content={content} companyContext={ctx} onPrint={print} onClose={close}/>);
  expect(screen.queryByText('Монтаж')).not.toBeInTheDocument();
  expect(close).toHaveBeenCalled();
  expect(print).toHaveBeenCalledTimes(1);
});

test('wrong selected company cannot preview even an existing local estimate HTML',()=>{
  render(<PreviewModal title="ЛСР" content={content} companyContext={{...ctx,selectedCompanyId:3,selectedCompany:{companyId:3,role:'директор'}}}/>);
  expect(screen.queryByText('Монтаж')).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Распечатать'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Скачать XLSX'})).toBeDisabled();
});
