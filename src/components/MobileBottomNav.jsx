import React from 'react';
import { ChevronUp, FolderKanban, LayoutDashboard, MessageSquare, Package } from 'lucide-react';

const MOBILE_NAV_ITEMS = [
  {id:'dashboard',icon:<LayoutDashboard size={20}/>,label:'Главная'},
  {id:'projects',icon:<FolderKanban size={20}/>},
  {id:'warehouse',icon:<Package size={20}/>,label:'Склад'},
  {id:'companychat',icon:<MessageSquare size={20}/>,label:'Чат',isPanel:true},
  {id:'more',icon:<ChevronUp size={20}/>,label:'Ещё'},
];

export default function MobileBottomNav({activePage, isMobile, unreadMessagesCount, menuItems = [], navigateTo, setActivePage, setShowMobileMenu, setShowQuickActions, setShowChatPanel}) {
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
    <nav aria-label="Нижнее меню" className="mobile-bottom-nav safe-bottom-bar" style={{'--safe-pad-top':'6px','--safe-pad-bottom':'8px','--safe-pad-x':'0px',backgroundColor:activePage==='dashboard'?'#0f172a':'white',borderTop:activePage==='dashboard'?'1px solid rgba(148,163,184,0.18)':'1.5px solid #e5e7eb',display:isMobile?'flex':'none',justifyContent:'space-around',zIndex:200,boxShadow:'0 -4px 20px rgba(0,0,0,0.06)'}}>
      {visibleItems.map(item=>(
        <button type="button" key={item.id} onClick={()=>{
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
        }} aria-current={activePage===item.id?'page':undefined} style={{flex:'1 1 0',minWidth:'44px',minHeight:'44px',font:'inherit',justifyContent:'center',border:0,position:'relative',display:'flex',flexDirection:'column',alignItems:'center',cursor:'pointer',padding:'4px 2px',borderRadius:'8px',backgroundColor:activePage===item.id?(activePage==='dashboard'?'rgba(249,115,22,0.15)':'#fff7ed'):'transparent'}}>
          <span style={{color:activePage===item.id?'#f97316':activePage==='dashboard'?'#94a3b8':'#6b7280',position:'relative'}}>
            {item.icon}
            {item.id==='companychat'&&unreadMessagesCount>0&&<span style={{position:'absolute',top:'-6px',right:'-8px',backgroundColor:'#ef4444',color:'white',borderRadius:'10px',padding:'1px 5px',fontSize:'9px',fontWeight:'700',minWidth:'14px',textAlign:'center',lineHeight:'1.2'}}>{unreadMessagesCount>99?'99+':unreadMessagesCount}</span>}
          </span>
          <span style={{fontSize:'11px',color:activePage===item.id?(activePage==='dashboard'?'#fb923c':'#c2410c'):activePage==='dashboard'?'#cbd5e1':'#475569',fontWeight:activePage===item.id?'700':'400',marginTop:'2px'}}>{item.label || allowedMenuItems.get(item.id)?.label}</span>
        </button>
      ))}
    </nav>
  );
}
