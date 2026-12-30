import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import CompanyContextSwitcher from './CompanyContextSwitcher';

test.each([true, false])('при смене компании видны новое название и доступные варианты (главная %s)', dashboard => {
  const setSelectedCompanyId = jest.fn();
  const companies = [
    {companyId:11, companyName:'Учебное предприятие Север'},
    {companyId:22, companyName:'Учебное предприятие Юг'},
  ];
  const context = {companies, selectedCompanyId:11, selectedCompany:companies[0], selectionChanged:true, setSelectedCompanyId};
  const view = props => <CompanyContextSwitcher dashboard={dashboard} isMobile companyContext={{...context,...props}}/>;
  const {rerender} = render(view({}));
  const select = screen.getByRole('combobox', {name:'Выбор компании'});
  expect(select).toHaveStyle({minHeight:'44px'});
  expect(screen.getByRole('status')).toHaveTextContent('Учебное предприятие Север');
  expect(screen.getByRole('status')).toHaveStyle({overflowWrap:'anywhere'});
  expect(screen.getByRole('button', {name:'Скрыть уведомление о смене компании'})).toHaveStyle({minWidth:'44px'});
  expect(screen.getAllByRole('option')).toHaveLength(2);
  fireEvent.change(select, {target:{value:'22'}});
  expect(setSelectedCompanyId).toHaveBeenCalledWith('22');
  rerender(view({selectedCompanyId:22, selectedCompany:companies[1], selectionChanged:false, loading:true}));
  expect(select).toHaveDisplayValue('Учебное предприятие Юг');
  expect(select).toBeDisabled();
  expect(screen.queryByRole('status')).toBeNull();
});
