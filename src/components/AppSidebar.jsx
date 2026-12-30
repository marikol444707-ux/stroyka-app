import React, { useState } from 'react';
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
      <div ref={sidebarRef} className="app-sidebar safe-drawer" onMouseLeave={isMobile ? ()=>setSidebarOpen(false) : undefined} style={{position:'fixed',top:0,left:0,height:'100vh',width:isMobile?'min(86vw,300px)':'240px',backgroundColor:theme.sidebar,color:'white',zIndex:300,transform:isOpen?'translateX(0)':'translateX(-100%)',transition:'transform 0.25s cubic-bezier(0.4,0,0.2,1)',display:'flex',flexDirection:'column',boxShadow:isOpen?'4px 0 30px rgba(0,0,0,0.15)':'none'}}>
        <div style={{padding:'22px 20px',borderBottom:'1px solid rgba(255,255,255,0.08)'}}><img src="/site-assets/brand/logo-c2-dark.svg" alt="СтройКа" width="130" height="36" style={{display:'block',height:'36px',width:'auto'}} /><p style={{margin:'8px 0 0',color:'rgba(255,255,255,0.4)',fontSize:'11px'}}>ERP система</p></div>
        <div style={{padding:'14px',borderBottom:'1px solid rgba(255,255,255,0.08)'}}><button type="button" aria-label="Аккаунт" onClick={()=>setAccountOpen(true)} style={{width:'100%',fontFamily:'inherit',backgroundColor:'rgba(255,255,255,0.06)',borderRadius:'10px',padding:'12px',display:'flex',alignItems:'center',gap:'10px',border:'none',cursor:'pointer',textAlign:'left'}}><div style={{width:'36px',height:'36px',borderRadius:'10px',backgroundColor:colorForRole(currentRole),display:'flex',alignItems:'center',justifyContent:'center',fontSize:'14px',color:'white',fontWeight:'800',flexShrink:0}}>{currentName.charAt(0)}</div><div style={{overflow:'hidden'}}><div style={{fontSize:'13px',fontWeight:'600',color:'white',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{currentName}</div><div style={{fontSize:'11px',color:'rgba(255,255,255,0.4)',marginTop:'1px'}}>{labels[currentRole]||currentRole}</div></div></button></div>
        <nav aria-label="Меню" style={{padding:'10px',flex:1,overflowY:'auto'}}>
          {groupMenuItems(items, menuRole).map(group => (<div key={group.id} style={{marginTop:group.standalone?14:0}}>
            {!group.standalone ? <p style={{margin:'14px 12px 4px',fontSize:'11px',fontWeight:'700',letterSpacing:'0.02em',color:'rgba(255,255,255,0.45)'}}>{group.label}</p> : null}
            {group.items.map(item => {
            const active = isMenuItemActive(item, activePage);
            const badgeCount = item.id === 'crm' ? crmDueTodayCount : supplyBadgeCount(item);
            return (<button key={item.id} type="button" aria-label={item.label} aria-current={active ? 'page' : undefined} onClick={()=>{ openPage(item.id); closeAfterNavigate(); }} style={{width:'100%',fontFamily:'inherit',textAlign:'left',display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',borderRadius:'8px',cursor:'pointer',marginBottom:'2px',backgroundColor:active?'rgba(249,115,22,0.15)':'transparent',border:active?'1px solid rgba(249,115,22,0.3)':'1px solid transparent',transition:'all 0.15s'}}><span style={{color:active?theme.accent:'rgba(255,255,255,0.5)',flexShrink:0,position:'relative'}}>{item.icon}{badgeCount>0&&<span style={{position:'absolute',top:'-6px',right:'-8px',backgroundColor:theme.danger,color:'white',borderRadius:'10px',padding:'1px 5px',fontSize:'9px',fontWeight:'700',minWidth:'14px',textAlign:'center',lineHeight:'1.2'}}>{badgeCount>99?'99+':badgeCount}</span>}</span><span style={{fontSize:'13px',fontWeight:active?'600':'400',color:active?'white':'rgba(255,255,255,0.6)',flex:1}}>{item.label}</span>{item.id==='crm'&&crmDueTodayCount>0&&<span aria-label={crmDueTodayCount + ' обращений ждут ответа сегодня'} style={{backgroundColor:theme.danger,color:'white',borderRadius:'10px',padding:'1px 6px',fontSize:'10px',fontWeight:'700'}}>{crmDueTodayCount}</span>}{active&&<ChevronRight size={14} color={theme.accent}/>}</button>);
            })}
            {group.id === 'control' && showContracts && (
              <button type="button" onClick={()=>{openPage('accounting'); openSupplierContractCheck(); closeAfterNavigate();}}
                style={{width:'100%',minHeight:'44px',fontFamily:'inherit',textAlign:'left',display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',borderRadius:'8px',cursor:'pointer',backgroundColor:'transparent',border:'1px solid transparent',color:'rgba(255,255,255,0.6)'}}>
                <ScrollText size={18} style={{flexShrink:0}} aria-hidden="true"/>
                <span style={{fontSize:'13px',overflowWrap:'anywhere'}}>Договоры поставщиков</span>
              </button>
            )}
          </div>))}
        </nav>
        <div style={{padding:'10px',borderTop:'1px solid rgba(255,255,255,0.08)'}}>
          <button type="button" aria-label="Выйти" onClick={logout} style={{width:'100%',fontFamily:'inherit',textAlign:'left',display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',borderRadius:'8px',cursor:'pointer',backgroundColor:'rgba(239,68,68,0.1)',border:'1px solid rgba(239,68,68,0.2)'}}><LogOut size={18} color='#ef4444'/><span style={{fontSize:'13px',color:'#ef4444',fontWeight:'500'}}>Выйти</span></button>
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
