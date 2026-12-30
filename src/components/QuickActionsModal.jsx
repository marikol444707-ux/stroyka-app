import React from 'react';
import { AssignmentLink } from '../features/notifications/AssignmentLink';
import { canCreateAssignment } from '../features/assignments/canCreateAssignment';
import { Bot, ClipboardList, CloudSun, CreditCard, FolderKanban, MessageSquare, Package, Plus, ReceiptText, Truck, X } from 'lucide-react';
import './QuickActionsModal.css';
import { createQuickActionHandlers } from '../features/quick-actions/quickActionHandlers';
import { getQuickActionsForUser, QUICK_ACTION_IDS } from '../features/quick-actions/quickActionRegistry';

export default function QuickActionsModal({
  showQuickActions,
  companyId,
  companyMode,
  projectId,
  menuItems,
  setShowQuickActions,
  user,
  projects,
  visibleActiveProjects,
  openReceiveInvoice,
  setActivePage,
  setWarehouseTab,
  navigateTo,
  API,
  setNewTransfer,
  setShowTransferForm,
  setSelectedWarehouseProject,
  setAddExpenseProject,
  setNewManualExpense,
  setShowOwnExpenseForm,
  setShowChatPanel,
  setShowAiAssistant,
}) {
  const [, setAssignmentLink] = React.useContext(AssignmentLink);
  const closeButton = React.useRef(null);
  const opener = React.useRef(null);
  React.useLayoutEffect(() => {
    if (!showQuickActions) return;
    const previous = document.activeElement;
    if (previous !== closeButton.current) opener.current = previous;
    closeButton.current?.focus();
  }, [showQuickActions]);

  if (!showQuickActions) return null;
  const pages = new Set(menuItems?.map(item => item.id));
  const activeCompany = companyMode ? companyId : companyId || user?.companyId;
  const createAssignment = pages.has('assignments') && canCreateAssignment(user)
    && (!companyMode || companyMode === 'company') && user.id && activeCompany
    && typeof setAssignmentLink === 'function';
  const noop = () => {};
  const safeFn = (fn, fallback = noop) => (typeof fn === 'function' ? fn : fallback);
  const closeQuickActions = () => safeFn(setShowQuickActions)(false);
  // An action can open another form. Only restore focus on dismissal.
  const dismiss = () => {
    closeQuickActions();
    if (opener.current?.isConnected) opener.current.focus?.({preventScroll:true});
  };
  const onKeyDown = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    if (event.key !== 'Tab') return;
    const buttons = event.currentTarget.querySelectorAll('button:not(:disabled)');
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };

  const iconByAction = {
    [QUICK_ACTION_IDS.ASSIGNMENTS]: <ClipboardList size={24}/>,
    [QUICK_ACTION_IDS.RECEIVE_WAREHOUSE]: <Plus size={24}/>,
    [QUICK_ACTION_IDS.TRANSFER_MATERIAL]: <Truck size={24}/>,
    [QUICK_ACTION_IDS.OBJECT_EXPENSE]: <ReceiptText size={24}/>,
    [QUICK_ACTION_IDS.OWN_EXPENSE]: <CreditCard size={24}/>,
    [QUICK_ACTION_IDS.CHAT]: <MessageSquare size={24}/>,
    [QUICK_ACTION_IDS.WEATHER]: <CloudSun size={24}/>,
    [QUICK_ACTION_IDS.PROJECTS]: <FolderKanban size={24}/>,
    [QUICK_ACTION_IDS.WAREHOUSE]: <Package size={24}/>,
    [QUICK_ACTION_IDS.AI]: <Bot size={24}/>,
  };
  const handlers = createQuickActionHandlers({
    API,
    close: closeQuickActions,
    startAssignment: createAssignment ? () => setAssignmentLink({
      intent: 'create', companyId: activeCompany, userId: user.id, projectId,
    }) : null,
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
  });
  const actions = getQuickActionsForUser(user, {surface:'web'}).filter(action => {
    if (action.id === QUICK_ACTION_IDS.ASSIGNMENTS) return !menuItems || createAssignment;
    // The app shell already exposes chat in its header and mobile bar.
    if (menuItems && [QUICK_ACTION_IDS.PROJECTS, QUICK_ACTION_IDS.WAREHOUSE, QUICK_ACTION_IDS.CHAT].includes(action.id)) return false;
    if (menuItems && action.appPage === 'warehouse') return pages.has('warehouse');
    return true;
  }).map(action => ({
    ...action,
    label: action.id === QUICK_ACTION_IDS.ASSIGNMENTS && createAssignment ? 'Создать поручение' : action.label,
    icon: iconByAction[action.id] || <Plus size={24}/>,
    action: handlers[action.id],
  })).filter(action => typeof action.action === 'function');

  return (
    <div className="quick-actions-overlay" onMouseDown={event => {
      if (event.target === event.currentTarget) {
        event.preventDefault();
        dismiss();
      }
    }}>
      <div className="quick-actions-dialog" role="dialog" aria-modal="true" aria-label="Быстрые действия" onKeyDown={onKeyDown}>
        <div className="quick-actions-heading">
          <strong>Быстрые действия</strong>
          <button ref={closeButton} title="Закрыть быстрые действия" type="button"
            aria-label="Закрыть быстрые действия" onClick={dismiss}>
            <X size={20} aria-hidden="true"/>
          </button>
        </div>
        <div className="quick-actions-grid">
          {actions.map(btn => (
            <button type="button" key={btn.id} onClick={btn.action}>
              <span aria-hidden="true">{btn.icon}</span>
              <span>{btn.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
