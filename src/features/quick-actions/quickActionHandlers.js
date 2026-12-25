import { createMaterialTransferForm } from '../warehouse/warehouseInitialForms';
import { createManualExpenseForm } from '../payments/paymentInitialForms';
import { QUICK_ACTION_IDS } from './quickActionRegistry';

const noop = () => {};
const safeFn = (fn, fallback = noop) => (typeof fn === 'function' ? fn : fallback);

export function createQuickActionHandlers({
  API,
  close = noop,
  startAssignment,
  navigateTo,
  openReceiveInvoice,
  projects,
  setActivePage,
  setAddExpenseProject,
  setNewTransfer,
  setNewManualExpense,
  setSelectedWarehouseProject,
  setShowAiAssistant,
  setShowChatPanel,
  setShowOwnExpenseForm,
  setShowTransferForm,
  setWarehouseTab,
  visibleActiveProjects,
} = {}) {
  const closeAction = safeFn(close);
  const openPage = safeFn(navigateTo, safeFn(setActivePage));
  const listVisibleProjects = typeof visibleActiveProjects === 'function'
    ? visibleActiveProjects
    : (items) => (Array.isArray(items) ? items.filter((p) => !p?.archived) : []);

  return {
    [QUICK_ACTION_IDS.ASSIGNMENTS]: () => {
      closeAction();
      if (startAssignment) startAssignment();
      openPage('assignments');
    },
    [QUICK_ACTION_IDS.RECEIVE_WAREHOUSE]: () => {
      safeFn(openReceiveInvoice)('');
      closeAction();
    },
    [QUICK_ACTION_IDS.TRANSFER_MATERIAL]: async () => {
      const visible = listVisibleProjects(projects);
      openPage('warehouse');
      const projectName = visible.length===1 ? visible[0].name : '';
      safeFn(setNewTransfer)(createMaterialTransferForm({items:[],fromLocation:projectName}));
      safeFn(setSelectedWarehouseProject)(projectName);
      safeFn(setWarehouseTab)('objects');
      safeFn(setShowTransferForm)(true);
      closeAction();
    },
    [QUICK_ACTION_IDS.OBJECT_EXPENSE]: () => {
      const visible = listVisibleProjects(projects);
      safeFn(setNewManualExpense)(createManualExpenseForm());
      safeFn(setAddExpenseProject)(visible.length === 1 ? visible[0].name : '__choose__');
      closeAction();
    },
    [QUICK_ACTION_IDS.OWN_EXPENSE]: () => {
      closeAction();
      safeFn(setShowOwnExpenseForm)(true);
    },
    [QUICK_ACTION_IDS.CHAT]: () => {
      closeAction();
      safeFn(setShowChatPanel)(true);
    },
    [QUICK_ACTION_IDS.WEATHER]: () => {
      closeAction();
      openPage('weather');
    },
    [QUICK_ACTION_IDS.PROJECTS]: () => {
      closeAction();
      openPage('projects');
    },
    [QUICK_ACTION_IDS.WAREHOUSE]: () => {
      closeAction();
      openPage('warehouse');
    },
    [QUICK_ACTION_IDS.AI]: () => {
      closeAction();
      safeFn(setShowAiAssistant)(true);
    },
  };
}
