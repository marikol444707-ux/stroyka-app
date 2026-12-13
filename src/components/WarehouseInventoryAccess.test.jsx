import React from 'react';
import { render, screen } from '@testing-library/react';
import WarehousePage from './WarehousePage';

jest.mock('../features/inventory-reconciliation/InventoryWorkspace', () => ({
  __esModule: true,
  default: props => <div data-testid="inventory-workspace">{props.API}|{props.companyContext?.selectedCompanyId}|{props.user?.role}</div>,
  inventoryReconciliationEnabled: () => process.env.REACT_APP_INVENTORY_RECONCILIATION_ENABLED === '1',
}));
jest.mock('./WarehouseTabsNav', () => () => <div data-testid="warehouse-tabs">Общие вкладки склада</div>);
jest.mock('./WarehouseOperationsPanel', () => () => <div data-testid="legacy-operations">Прежний склад</div>);
jest.mock('../features/tool-custody/ToolsWorkspace', () => () => null);
jest.mock('../features/warehouse/WarehouseDistributionPanel', () => () => null);
jest.mock('../features/human-approved-actions/HumanApprovedActionReviewPanel', () => () => null);
jest.mock('./WarehouseMaterialControlOverview', () => () => null);
jest.mock('./WarehouseInvoicesPanel', () => () => <div data-testid="warehouse-invoices">Накладные</div>);
jest.mock('./WarehouseMainStockPanel', () => () => <div data-testid="main-stock">Основной склад</div>);
jest.mock('./WarehouseCompanyWarehousesPanel', () => () => null);
jest.mock('./WarehouseHistoryPanel', () => () => null);
jest.mock('./WarehouseObjectsPanel', () => () => null);

const flag = 'REACT_APP_INVENTORY_RECONCILIATION_ENABLED';
const originalFlag = process.env[flag];

function restoreFlag() {
  if (originalFlag === undefined) delete process.env[flag];
  else process.env[flag] = originalFlag;
}

afterEach(restoreFlag);

test('foreman always has the warehouse section for invoices and acceptance', () => {
  let roles;
  process.env[flag] = '0';
  jest.isolateModules(() => { roles = require('../constants/roles').ROLES; });
  expect(roles.прораб).toContain('warehouse');
});

test('foreman warehouse shows invoices instead of replacing the page with inventory only', () => {
  process.env[flag] = '1';
  render(<WarehousePage
    API="/api"
    C={{}}
    companyContext={{ mode: 'company', selectedCompanyId: 2 }}
    projects={[{ id: 11, name: 'Назначенный объект' }]}
    refreshData={jest.fn()}
    showPreview={jest.fn()}
    user={{ id: 17, role: 'прораб', name: 'Прораб' }}
    visibleActiveProjects={value => value}
    warehouseTab="invoices"
  />);

  expect(screen.getByTestId('warehouse-tabs')).toBeInTheDocument();
  expect(screen.getByTestId('warehouse-invoices')).toHaveTextContent('Накладные');
  expect(screen.queryByTestId('inventory-workspace')).not.toBeInTheDocument();
});

test('режим инвентаризации приходит с сервера до открытия формы', async () => {
  const previous=global.fetch;
  try {
    process.env[flag]='0';
    global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({inventoryReconciliation:true,toolCustody:false,distribution:false,transfers:false})});
    render(<WarehousePage API="/api" C={{}} companyContext={{mode:'company',selectedCompanyId:2}}
      warehouseTab="inventory" user={{id:17,role:'кладовщик'}} projects={[]} visibleActiveProjects={v=>v}/>);
    expect(screen.queryByTestId('legacy-operations')).not.toBeInTheDocument();
    expect(await screen.findByTestId('inventory-workspace')).toBeInTheDocument();
  } finally {global.fetch=previous;}
});
