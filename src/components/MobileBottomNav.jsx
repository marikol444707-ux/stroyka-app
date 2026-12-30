import React from 'react';
import { ChevronUp, FolderKanban, LayoutDashboard, MessageSquare, Package } from 'lucide-react';

const MOBILE_NAV_ITEMS = [
  {id:'dashboard',icon:<LayoutDashboard size={20}/>,label:'Главная'},
  {id:'projects',icon:<FolderKanban size={20}/>},
  {id:'warehouse',icon:<Package size={20}/>,label:'Склад'},
  {id:'companychat',icon:<MessageSquare size={20}/>,label:'Чат',isPanel:true},
  {id:'more',icon:<ChevronUp size={20}/>,label:'Ещё'},
];

export default function MobileBottomNav({activePage, isMobile, moreButtonRef, menuOpen = false, unreadMessagesCount, menuItems = [], navigateTo, setActivePage, setShowMobileMenu, setShowQuickActions, setShowChatPanel}) {
  const noop = () => {};
  const safeMenuItems = Array.isArray(menuItems) ? menuItems : [];
  const openPage = typeof navigateTo === 'function' ? navigateTo : (typeof setActivePage === 'function' ? setActivePage : noop);
  const toggleMobileMenu = typeof setShowMobileMenu === 'function' ? setShowMobileMenu : noop;
  const changeQuickActions = typeof setShowQuickActions === 'function' ? setShowQuickActions : noop;
  const toggleChatPanel = typeof setShowChatPanel === 'function' ? setShowChatPanel : noop;
  const allowedMenuItems = new Map(safeMenuItems.map(item => [item.id, item]));
  const visibleItems = MOBILE_NAV_ITEMS.filter(item => item.id === 'more' || item.id === 'companychat' || allowedMenuItems.has(item.id));
  const goToPage = (pageId) => {
    openPage(pageId);
  };
  return (
    <nav aria-label="Нижнее меню" className="mobile-bottom-nav safe-bottom-bar" style={{'--safe-pad-top':'6px','--safe-pad-bottom':'8px','--safe-pad-x':'0px',display:isMobile?'flex':'none',justifyContent:'space-around',zIndex:200,boxShadow:'0 -4px 20px rgba(0,0,0,0.06)'}}>
      {visibleItems.map(item=>(
        <button type="button" key={item.id}
          ref={item.id === 'more' ? moreButtonRef : undefined}
          aria-label={item.id === 'companychat' && unreadMessagesCount > 0 ? 'Чат, непрочитанных: ' + unreadMessagesCount : undefined}
          aria-expanded={item.id === 'more' ? menuOpen : undefined}
          aria-controls={item.id === 'more' && menuOpen ? 'mobile-sections' : undefined}
          onClick={()=>{
          if(item.id==='more'){
            toggleMobileMenu(s=>!s);
            changeQuickActions(false);
          } else if(item.id==='companychat'){
            toggleChatPanel(s=>!s);
            toggleMobileMenu(false);
            changeQuickActions(false);
          } else {
            goToPage(item.id);
            toggleMobileMenu(false);
            changeQuickActions(false);
          }
        }} aria-current={activePage===item.id?'page':undefined} style={{flex:'1 1 0',minWidth:'44px',minHeight:'44px',justifyContent:'center',border:0,position:'relative',display:'flex',flexDirection:'column',alignItems:'center',cursor:'pointer',padding:'4px 2px',borderRadius:'8px'}}>
          <span style={{display:'inline-flex',alignItems:'center',gap:'3px'}}>
            {item.icon}
            {item.id === 'companychat' && unreadMessagesCount > 0 && (
              <span aria-hidden="true" style={{
                backgroundColor:'#a92337', color:'#fff', borderRadius:'12px', padding:'1px 4px',
                fontSize:'10px', fontWeight:700, lineHeight:1.3, minWidth:'16px',
                boxSizing:'border-box', textAlign:'center', pointerEvents:'none',
              }}>
                {unreadMessagesCount > 99 ? '99+' : unreadMessagesCount}
              </span>
            )}
          </span>
          <span style={{fontSize:'11px',marginTop:'2px'}}>{item.label || allowedMenuItems.get(item.id)?.label}</span>
        </button>
      ))}
    </nav>
  );
}
