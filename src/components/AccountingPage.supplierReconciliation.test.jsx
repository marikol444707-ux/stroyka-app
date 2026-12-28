import React from 'react';
import {render,screen} from '@testing-library/react';
import AccountingPage from './AccountingPage';

jest.mock('./AccountingTabsNav',()=>()=>null);
jest.mock('../features/supplier-payments/AccountingSupplierContracts',()=>()=> <div>Договоры поставщиков</div>);
jest.mock('./AccountingSupplierDocumentsPanel',()=>()=> <div>Документы поставщиков</div>);
const props={API:'/api',accountingTab:'supplierDocs',companyContext:{mode:'company',selectedCompanyId:2,
  selectedCompany:{role:'бухгалтер'}},user:{id:5,role:'бухгалтер'},card:{},btnB:{},showPreview:jest.fn(),C:{}};

test('the scoped read-only draft is accessible in Accounting → Supplier documents between existing panels',()=>{
  const {rerender}=render(<AccountingPage {...props}/>);
  expect(screen.getByText('Договоры поставщиков')).toBeInTheDocument();
  expect(screen.getByText('Акт сверки с поставщиком')).toBeInTheDocument();
  expect(screen.getByText('Документы поставщиков')).toBeInTheDocument();
  rerender(<AccountingPage {...props} companyContext={{...props.companyContext,mode:'all_companies'}}/>);
  expect(screen.queryByText('Акт сверки с поставщиком')).not.toBeInTheDocument();
});
