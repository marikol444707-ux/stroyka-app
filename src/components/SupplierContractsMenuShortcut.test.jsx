import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { buildAppMenuItems, showSupplierContractsShortcut } from './AppMenuItems';
import AppSidebar from './AppSidebar';
import MobileMenuSheet from './MobileMenuSheet';
import { registerContractCheckOpener } from '../features/supplier-payments/contractCheckPlace';

const items = buildAppMenuItems().filter(item => ['analytics', 'accounting'].includes(item.id));
const company = {companyId: 7, role:'директор', active:true};
const context = {mode:'company', context:{companies:[company]}, selectedCompanyId:7, selectedCompany:company};
const label = 'Договоры поставщиков';

test.each([
  ['another role', {...context,selectedCompany:{...company,role:'бухгалтер'}}, items],
  ['loading', {...context,loading:true}, items],
  ['error', {...context,error:'Ошибка'}, items],
  ['aggregate', {...context,mode:'all_companies'}, items],
  ['read only', {...context,selectedCompany:{...company,readOnly:true}}, items],
  ['inactive company', {...context,selectedCompany:{...company,companyActive:false}}, items],
  ['stale company', {...context,selectedCompanyId:8}, items],
  ['missing context', {...context,context:null}, items],
  ['accounting unavailable', context, items.filter(item=>item.id!=='accounting')],
])('hides the shortcut for %s', (_name, selected, menu) => {
  expect(showSupplierContractsShortcut(menu, 'директор', selected)).toBe(false);
});

test.each(['desktop', 'mobile'])('%s opens the existing contract check destination', kind => {
  const navigateTo = jest.fn();
  const close = jest.fn();
  const opener = jest.fn();
  const unregister = registerContractCheckOpener(opener);
  try {
    const common = {menuItems:items, activePage:'analytics', navigateTo, companyContext:context};
    const view = kind === 'desktop'
      ? render(<AppSidebar {...common} user={{id:1,role:'директор'}}/>)
      : render(<MobileMenuSheet {...common} role="директор" showMobileMenu setShowMobileMenu={close}/>);
    fireEvent.click(screen.getByRole('button',{name:label}));
    expect(navigateTo).toHaveBeenCalledWith('accounting');
    expect(opener).toHaveBeenCalledTimes(1);
    if (kind === 'mobile') expect(close).toHaveBeenCalledWith(false);
    const changed = {...common,companyContext:{...context,mode:'all_companies'}};
    view.rerender(kind === 'desktop'
      ? <AppSidebar {...changed} user={{id:1,role:'директор'}}/>
      : <MobileMenuSheet {...changed} role="директор" showMobileMenu setShowMobileMenu={close}/>);
    expect(screen.queryByRole('button',{name:label})).toBeNull();
  } finally { unregister(); }
});
