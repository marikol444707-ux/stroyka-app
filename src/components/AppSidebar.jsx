import React, { useState } from 'react';
import './AppSidebar.css';
import { ChevronRight, LogOut, ScrollText } from 'lucide-react';
import { C as DEFAULT_C } from '../constants/uiTheme';
import { controlNavigationRole, groupMenuItems, isMenuItemActive, showSupplierContractsShortcut } from './AppMenuItems';
import { openSupplierContractCheck } from '../features/supplier-payments/contractCheckPlace';
import useCrmDueTodayCount from '../features/crm/useCrmDueTodayCount';
import AccountProfileModal from '../features/account/AccountProfileModal';

export default function AppSidebar({
  API = '',
  isMobile,
  sidebarRef,
  sidebarVisible,
  setSidebarVisible,
  C,
  user,
  companyContext,
  crmLeads,
  roleLabels,
  roleColor,
  menuItems,
  supplyRequests,
  isLeadership,
  isMasterRole,
  activePage,
  navigateTo,
  handleLogout,
}) {
  const theme = C || DEFAULT_C;
  const currentUser = user || {};
  const currentRole = currentUser.role || '';
  const currentName = currentUser.name || 'Пользователь';
  const currentUserId = currentUser.id;
  const requests = Array.isArray(supplyRequests) ? supplyRequests : [];
  const items = Array.isArray(menuItems) ? menuItems : [];
  const menuRole = controlNavigationRole(user, companyContext);
  const showContracts = showSupplierContractsShortcut(items, menuRole, companyContext);
  const crmDueTodayCount = useCrmDueTodayCount({
    API,
    enabled: !companyContext?.loading && !companyContext?.error && items.some(item => item.id === 'crm'),
    scope: `${currentUserId}:${currentRole}:${companyContext?.mode}:${companyContext?.selectedCompanyId}`,
    leads: crmLeads,
  });
  const setSidebarOpen = typeof setSidebarVisible === 'function' ? setSidebarVisible : () => {};
  const openPage = typeof navigateTo === 'function' ? navigateTo : () => {};
  const logout = typeof handleLogout === 'function' ? handleLogout : () => {};
  const [accountOpen, setAccountOpen] = useState(false);
  const finishAccountDeletion = () => {
    setAccountOpen(false);
    logout();
  };
  const leadershipCheck = typeof isLeadership === 'function'
    ? isLeadership
    : () => ['директор', 'зам_директора', 'system_owner'].includes(currentRole);
  const masterRoleCheck = typeof isMasterRole === 'function'
    ? isMasterRole
    : () => ['мастер', 'субподрядчик', 'бригадир'].includes(currentRole);
  const labels = roleLabels || {};
  const colorForRole = typeof roleColor === 'function' ? roleColor : () => theme.accent || '#f97316';
  const isOpen = isMobile ? sidebarVisible : true;
  const closeAfterNavigate = () => {
    if (isMobile) setSidebarOpen(false);
  };
  const supplyBadgeCount = item => {
    if (item.id !== 'supply' || !requests.length) return 0;
    if (currentRole === 'прораб') return requests.filter(r => r.status === 'Новая').length;
    if (leadershipCheck()) return requests.filter(r => r.status === 'Подтверждена прорабом').length;
    if (masterRoleCheck()) {
      return requests.filter(r => (r.createdBy === currentName || r.requestedById === currentUserId) && (r.status === 'Утверждена' || r.status === 'Отклонена')).length;
    }
    return 0;
  };

  return (
    <>
      {isMobile && <div style={{position:'fixed',top:0,left:0,width:'16px',height:'100vh',zIndex:200}} onMouseEnter={()=>setSidebarOpen(true)}/>}
      <div ref={sidebarRef} inert={!isOpen} className="app-sidebar safe-drawer" onMouseLeave={isMobile ? ()=>setSidebarOpen(false) : undefined} style={{position:'fixed',top:0,left:0,height:'100vh',width:isMobile?'min(86vw,300px)':'240px',zIndex:300,transform:isOpen?'translateX(0)':'translateX(-100%)',transition:'transform 0.25s cubic-bezier(0.4,0,0.2,1)',display:'flex',flexDirection:'column',boxShadow:isOpen?'4px 0 30px rgba(0,0,0,0.15)':'none'}}>
        <div className="sidebar-brand">
          <img src="/site-assets/brand/logo-c2-dark.svg" alt="СтройКа" width="130" height="36" />
          <p>ERP система</p>
        </div>
        <div className="sidebar-profile">
          <button type="button" aria-label="Аккаунт" onClick={()=>setAccountOpen(true)}>
            <span className="sidebar-avatar" style={{borderColor:colorForRole(currentRole)}}>{currentName.charAt(0)}</span>
            <span className="sidebar-identity">
              <span>{currentName}</span>
              <span className="sidebar-role">{labels[currentRole]||currentRole}</span>
            </span>
          </button>
        </div>
        <nav aria-label="Меню" style={{padding:'10px',flex:1,overflowY:'auto'}}>
          {groupMenuItems(items, menuRole).map(group => (<div key={group.id} style={{marginTop:group.standalone?14:0}}>
            {!group.standalone && <p className="sidebar-group">{group.label}</p>}
            {group.items.map(item => {
              const active = isMenuItemActive(item, activePage);
              const isCrm = item.id === 'crm';
              const count = isCrm ? crmDueTodayCount : supplyBadgeCount(item);
              return (
                <button key={item.id} type="button" aria-label={item.label} aria-current={active ? 'page' : undefined}
                  onClick={()=>{ openPage(item.id); closeAfterNavigate(); }}>
                  {item.icon}
                  <span className="sidebar-label">{item.label}</span>
                  {count > 0 && (
                    <span className="sidebar-count" aria-label={isCrm ? count + ' обращений ждут ответа сегодня' : undefined}>
                      {!isCrm && count > 99 ? '99+' : count}
                    </span>
                  )}
                  {active && <ChevronRight size={14} aria-hidden="true"/>}
                </button>
              );
            })}
            {group.id === 'control' && showContracts && (
              <button type="button" onClick={()=>{openPage('accounting'); openSupplierContractCheck(); closeAfterNavigate();}}>
                <ScrollText size={18} aria-hidden="true"/>
                <span className="sidebar-label">Договоры поставщиков</span>
              </button>
            )}
          </div>))}
        </nav>
        <div className="sidebar-footer">
          <button type="button" aria-label="Выйти" onClick={logout}>
            <LogOut size={18} aria-hidden="true"/>Выйти
          </button>
        </div>
      </div>
      <AccountProfileModal
        API={API}
        user={currentUser}
        open={accountOpen}
        onClose={()=>setAccountOpen(false)}
        onDeleted={finishAccountDeletion}
        C={theme}
      />
    </>
  );
}
