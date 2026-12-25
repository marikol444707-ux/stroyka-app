import React from 'react';
import { render, screen } from '@testing-library/react';
import WarehousePage from './WarehousePage';

// Keep the actual WarehousePage tab/feature selection; leaf panels use synthetic
// markers (their operations are tested separately). No live data or posting.
jest.mock('./WarehouseInvoicesPanel', () => () => <div data-testid="receipt-registry"/>);
jest.mock('./WarehouseMainStockPanel', () => () => <div data-testid="main-stock"/>);
jest.mock('../features/warehouse/WarehouseDistributionPanel', () => () => <div data-testid="distribution"/>);
jest.mock('../features/tool-custody/ToolsWorkspace', () => () => <div data-testid="tools"/>);
jest.mock('../features/inventory-reconciliation/InventoryWorkspace', () => () => <div data-testid="inventory"/>);
jest.mock('../features/company-warehouses/CompanyWarehouses', () => () => <div data-testid="warehouse-directory"/>);
jest.mock('./WarehouseOperationsPanel', () => () => <div data-testid="legacy-operations"/>);
jest.mock('../features/warehouse/ProjectStockReturn', () => () => null);
jest.mock('../features/warehouse/WarehouseSupplierReturns', () => () => null);
jest.mock('../features/warehouse/StockWriteoff', () => () => null);
jest.mock('../features/human-approved-actions/HumanApprovedActionReviewPanel', () => () => null);
jest.mock('./WarehouseMaterialControlOverview', () => () => null);

const originalFetch = global.fetch;
afterEach(()=>{ global.fetch = originalFetch; });

test.each([
  ['invoices','receipt-registry','Накладные'],
  ['main','main-stock','Основной склад'],
  ['move','distribution','Перемещение'],
  ['tools','tools','Инструменты'],
  ['inventory','inventory','Инвентаризация'],
  ['warehouses','warehouse-directory','Склады'],
])('storekeeper start destination %s is a real existing warehouse workspace', async (tab, panel, tabLabel) => {
  global.fetch = jest.fn(async()=>({ok:true,json:async()=>({
    inventoryReconciliation:true,toolCustody:true,distribution:true,transfers:true,
  })}));
  const setWarehouseTab=jest.fn();
  render(<WarehousePage API="/api" C={{}} card={{}} btnO={{}} btnG={{}}
    user={{id:7,role:'кладовщик'}} companyContext={{mode:'company',selectedCompanyId:2,selectedCompany:{role:'кладовщик'}}}
    warehouseTab={tab} setWarehouseTab={setWarehouseTab} setShowForm={jest.fn()}
    projects={[]} visibleActiveProjects={v=>v} materials={[]} warehouseMain={[]} />);
  expect(screen.getByRole('button',{name:tabLabel})).toBeInTheDocument();
  expect(await screen.findByTestId(panel)).toBeInTheDocument();
  expect(setWarehouseTab).not.toHaveBeenCalled();
  expect(screen.queryByTestId('legacy-operations')).not.toBeInTheDocument();
});
