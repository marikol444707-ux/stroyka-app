import React from 'react';
import { AssignmentLink } from '../features/notifications/AssignmentLink';
import { canCreateAssignment } from '../features/assignments/canCreateAssignment';
import { Bot, ClipboardList, CloudSun, CreditCard, FolderKanban, MessageSquare, Package, Plus, ReceiptText, Truck, X } from 'lucide-react';
import { C as DEFAULT_C } from '../constants/uiTheme';
import { createQuickActionHandlers } from '../features/quick-actions/quickActionHandlers';
import { getQuickActionsForUser, QUICK_ACTION_IDS } from '../features/quick-actions/quickActionRegistry';

export default function QuickActionsModal({
  showQuickActions,
  companyId,
  companyMode,
  projectId,
  menuItems,
  setShowQuickActions,
  C,
  btnG,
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
  if (!showQuickActions) return null;
  const pages = new Set(menuItems?.map(item => item.id));
  const activeCompany = companyMode ? companyId : companyId || user?.companyId;
  const createAssignment = pages.has('assignments') && canCreateAssignment(user)
    && (!companyMode || companyMode === 'company') && user.id && activeCompany
    && typeof setAssignmentLink === 'function';
  const noop = () => {};
  const safeFn = (fn, fallback = noop) => (typeof fn === 'function' ? fn : fallback);
  const theme = C || DEFAULT_C;
  const closeQuickActions = () => safeFn(setShowQuickActions)(false);
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 640;
  const isSmallScreen = typeof window !== 'undefined' && window.innerWidth <= 860;

  const iconBg = (color) => `rgba(${color==='#f97316'?'249,115,22':color==='#22c55e'?'34,197,94':color==='#3b82f6'?'59,130,246':color==='#f59e0b'?'245,158,11':color==='#8b5cf6'?'139,92,246':color==='#10b981'?'16,185,129':color==='#06b6d4'?'6,182,212':'249,115,22'},.15)`;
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

  return (<>
    <div onMouseDown={e=>{e.preventDefault();closeQuickActions();}} style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.55)',zIndex:1700}}/>
    <div role="dialog" aria-label="Быстрые действия" onKeyDown={event=>{if(event.key==="Escape")closeQuickActions()}} style={{position:'fixed',top:isSmallScreen?'calc(var(--safe-top) + 16px)':'50%',left:'50%',transform:isSmallScreen?'translateX(-50%)':'translate(-50%,-50%)',backgroundColor:theme.bgWhite,borderRadius:'18px',padding:isMobile?'16px':'20px',zIndex:1701,boxShadow:'0 12px 50px rgba(0,0,0,0.4)',width:isSmallScreen?'min(520px, calc(100vw - var(--safe-left) - var(--safe-right) - 24px))':'min(520px, calc(92vw - var(--safe-left) - var(--safe-right)))',maxWidth:'calc(100vw - var(--safe-left) - var(--safe-right) - 24px)',maxHeight:isSmallScreen?'calc(100dvh - var(--safe-top) - var(--safe-bottom) - 32px)':'calc(100dvh - var(--safe-top) - var(--safe-bottom) - 24px)',overflowY:'auto',overflowX:'hidden',border:'1.5px solid '+theme.border,boxSizing:'border-box'}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px',marginBottom:'14px'}}>
        <b style={{color:theme.text,fontSize:'16px',lineHeight:1.2,overflowWrap:'anywhere'}}>⚡ Быстрые действия</b>
        <button  title="Закрыть быстрые действия" type="button" autoFocus aria-label="Закрыть быстрые действия" onClick={closeQuickActions} style={{...btnG,minWidth:44,minHeight:44,justifyContent:'center',padding:'4px 10px'}}><X size={14}/></button>
      </div>
      <div style={{display:'grid',gridTemplateColumns:isMobile?'repeat(2,minmax(0,1fr))':'repeat(auto-fit,minmax(110px,1fr))',gap:'10px',minWidth:0}}>
        {actions.map(btn=>(
          <button type="button" key={btn.id} onClick={btn.action} style={{fontFamily:'inherit',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',minHeight:isMobile?'104px':'auto',padding:isMobile?'12px 6px':'14px 8px',borderRadius:'14px',cursor:'pointer',backgroundColor:theme.bg,border:'1.5px solid '+theme.border,transition:'all 0.15s',minWidth:0,boxSizing:'border-box'}}>
            <span aria-hidden="true" style={{width:isMobile?'46px':'48px',height:isMobile?'46px':'48px',borderRadius:'14px',background:iconBg(btn.color),display:'flex',alignItems:'center',justifyContent:'center',marginBottom:'8px',color:btn.color,flex:'0 0 auto'}}>{btn.icon}</span>
            <span style={{fontSize:isMobile?'11px':'11px',color:theme.text,fontWeight:'600',textAlign:'center',lineHeight:'1.25',overflowWrap:'anywhere',maxWidth:'100%'}}>{btn.label}</span>
          </button>
        ))}
      </div>
    </div>
  </>);
}
