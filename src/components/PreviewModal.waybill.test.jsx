import {fireEvent, render, screen} from '@testing-library/react';
import PreviewModal from './PreviewModal';
import {buildWaybillDraft} from '../utils/print/waybillDraft';

const ctx={mode:'company',selectedCompanyId:2,selectedCompany:{companyId:2,role:'бухгалтер'}};
const content=buildWaybillDraft(ctx,{companyId:2,fullName:'ООО Тест'});

test('waybill has its own confirmed profile and stops printing on role/company change',()=>{
  const print=jest.fn(), close=jest.fn();
  const view=render(<PreviewModal title="Путевой лист" content={content} companyContext={ctx} onPrint={print} onClose={close}/>);
  expect(screen.getByText('ООО Тест')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Распечатать'}));
  expect(print).toHaveBeenCalledWith(expect.stringContaining('ООО Тест'));
  view.rerender(<PreviewModal title="Путевой лист" content={content} companyContext={{...ctx,selectedCompany:{companyId:2,role:'прораб'}}} onPrint={print} onClose={close}/>);
  expect(screen.queryByText('ООО Тест')).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Распечатать'})).toBeDisabled();
  expect(close).toHaveBeenCalled();
  expect(print).toHaveBeenCalledTimes(1);
});

test('another selected company cannot open a cached waybill',()=>{
  render(<PreviewModal title="Путевой лист" content={content} companyContext={{...ctx,selectedCompanyId:3,selectedCompany:{companyId:3,role:'бухгалтер'}}}/>);
  expect(screen.queryByText('ООО Тест')).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Распечатать'})).toBeDisabled();
});
