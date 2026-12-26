import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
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
  ['invoices','receipt-registry','Принять Накладные'],
  ['main','main-stock','Проверить наличие Основной склад'],
  ['move','distribution','Передать Перемещение'],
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
  expect(screen.getByRole('button',{name:tabLabel})).toHaveAttribute('aria-pressed','true');
  expect(await screen.findByTestId(panel)).toBeInTheDocument();
  expect(setWarehouseTab).not.toHaveBeenCalled();
  expect(screen.queryByTestId('legacy-operations')).not.toBeInTheDocument();
});

test.each([false,true])('primary actions open existing workspaces without posting, mobile=%s', async isMobile => {
  global.fetch = jest.fn(async()=>({ok:true,json:async()=>({
    inventoryReconciliation:true,toolCustody:true,distribution:true,transfers:true,
  })}));
  const hide = jest.fn();
  const submit = jest.fn(e => e.preventDefault());
  function Page() {
    const [tab, change] = React.useState('control');
    return <form onSubmit={submit}>
      <WarehousePage API="/api" C={{}} card={{}} btnO={{}} btnG={{}} isMobile={isMobile}
        user={{id:7,role:'кладовщик'}} companyContext={{mode:'company',selectedCompanyId:2,selectedCompany:{role:'кладовщик'}}}
        warehouseTab={tab} setWarehouseTab={change} setShowForm={hide}
        projects={[]} visibleActiveProjects={v=>v} materials={[]} warehouseMain={[]} />
    </form>;
  }
  render(<Page/>);
  const nav = within(screen.getByRole('navigation',{name:'Склад'}));
  const actions = within(nav.getByRole('group',{name:'Основные действия склада'}));
  expect(actions.getAllByRole('button')).toHaveLength(3);
  expect(nav.getAllByRole('button')).toHaveLength(9);
  expect(nav.getByRole('button',{name:'Контроль',pressed:true})).toBeVisible();
  for (const [name,panel] of [[/Проверить наличие/,'main-stock'],[/Принять/,'receipt-registry'],[/Передать/,'distribution']]) {
    fireEvent.click(actions.getByRole('button',{name}));
    expect(await screen.findByTestId(panel)).toBeVisible();
    expect(nav.getAllByRole('button',{pressed:true})).toHaveLength(1);
    expect(actions.getByRole('button',{name,pressed:true})).toBeVisible();
    expect(hide).toHaveBeenLastCalledWith(false);
  }
  expect(submit).not.toHaveBeenCalled();
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch).toHaveBeenCalledWith('/api/inventory/features',{cache:'no-store'});
});
