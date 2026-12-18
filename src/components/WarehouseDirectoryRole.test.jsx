import React from 'react';
import {render, screen, waitFor} from '@testing-library/react';
import WarehousePage from './WarehousePage';

jest.mock('../features/company-warehouses/CompanyWarehouses', () => () => <p>Справочник</p>);
jest.mock('./WarehouseMaterialControlOverview', () => () => <p>Остатки объекта</p>);
jest.mock('../features/human-approved-actions/HumanApprovedActionReviewPanel', () => () => null);

const original = global.fetch;
afterEach(() => {global.fetch = original;});

test('changing company to a foreman role hides a previously selected warehouse directory', async () => {
  global.fetch = jest.fn(async () => ({ok:true, json:async () => ({
    inventoryReconciliation:false, toolCustody:false, distribution:false, transfers:false,
  })}));
  const page = (id, role) => <WarehousePage user={{id:3,role:'директор'}} warehouseTab="warehouses"
    companyContext={{mode:'company',selectedCompanyId:id,selectedCompany:{role}}}
    projects={[]} C={{}} card={{}} materials={[]} API="/api"/>;
  const {rerender}=render(page(2,'кладовщик'));
  expect(screen.getByText('Склады')).toBeVisible();
  expect(screen.getByText('Справочник')).toBeVisible();
  rerender(page(3,'прораб'));
  expect(screen.queryByText('Склады')).not.toBeInTheDocument();
  expect(screen.queryByText('Справочник')).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByText('Остатки объекта')).toBeVisible());
});
