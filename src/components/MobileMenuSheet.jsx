import React from 'react';
import { ScrollText } from 'lucide-react';
import { C as DEFAULT_C } from '../constants/uiTheme';
import { groupMenuItems, isMenuItemActive, showSupplierContractsShortcut } from './AppMenuItems';

import { openSupplierContractCheck } from '../features/supplier-payments/contractCheckPlace';

export default function MobileMenuSheet({showMobileMenu, setShowMobileMenu, menuItems, activePage, navigateTo, setActivePage, role, companyContext, C}) {
  if (!showMobileMenu) return null;
  const theme = C || DEFAULT_C;
  const items = Array.isArray(menuItems) ? menuItems : [];
  const showContracts = showSupplierContractsShortcut(items, role, companyContext);
  const closeMenu = typeof setShowMobileMenu === 'function' ? setShowMobileMenu : () => {};
  const openPage = typeof navigateTo === 'function' ? navigateTo : (typeof setActivePage === 'function' ? setActivePage : () => {});
  return (
    <>
      <div className="mobile-menu-backdrop" onMouseDown={e=>{e.preventDefault();closeMenu(false);}} style={{top:0,left:0,right:0,bottom:'var(--app-mobile-nav-height)',backgroundColor:'rgba(0,0,0,0.5)',zIndex:299}}/>
      <div className="safe-sheet" style={{bottom:'var(--app-mobile-nav-height)',left:0,right:0,backgroundColor:theme.bgWhite,borderRadius:'16px 16px 0 0',paddingTop:'16px',paddingRight:'calc(16px + var(--safe-right))',paddingBottom:'16px',paddingLeft:'calc(16px + var(--safe-left))',zIndex:300,maxHeight:'min(60%, calc(100% - var(--app-mobile-nav-height)))',overflowY:'auto',boxShadow:'0 -8px 30px rgba(0,0,0,0.15)',borderTop:'1.5px solid '+theme.border,boxSizing:'border-box'}}>
        <div style={{textAlign:'center',marginBottom:'12px'}}><div style={{width:'36px',height:'4px',backgroundColor:theme.borderDark,borderRadius:'2px',margin:'0 auto'}}/></div>
        <div className="grid-3-mobile-1" style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:'8px'}}>
          {groupMenuItems(items, role).map(group => (
            <React.Fragment key={group.id}>
              {!group.standalone ? <div style={{gridColumn:'1 / -1',fontSize:'12px',fontWeight:700,color:theme.textSec,marginTop:'6px'}}>{group.label}</div> : null}
              {group.items.map(m=>(
                <button type="button" key={m.id} aria-current={isMenuItemActive(m,activePage) ? 'page' : undefined} onClick={()=>{
                  openPage(m.id);
                  closeMenu(false);
                }} style={{gridColumn:group.standalone?'1 / -1':undefined,minWidth:'44px',minHeight:'44px',font:'inherit',justifyContent:'center',overflowWrap:'anywhere',display:'flex',flexDirection:group.standalone?'row':'column',gap:group.standalone?8:0,alignItems:'center',padding:'12px 8px',borderRadius:'12px',cursor:'pointer',backgroundColor:isMenuItemActive(m, activePage)?'rgba(249,115,22,0.15)':'rgba(30,41,59,0.6)',border:'1px solid rgba(148,163,184,0.12)'}}>
                  <span style={{fontSize:'24px',marginBottom:group.standalone?0:'4px'}}>{m.icon}</span>
                  <span style={{fontSize:'11px',color:isMenuItemActive(m, activePage)?'#f97316':'#94a3b8',fontWeight:isMenuItemActive(m, activePage)?'700':'400',textAlign:'center',lineHeight:'1.3'}}>{m.label}</span>
                </button>
              ))}
              {group.id === 'control' && showContracts && (
                <button type="button" onClick={()=>{openPage('accounting'); openSupplierContractCheck(); closeMenu(false);}}
                  style={{gridColumn:'1 / -1',minHeight:'44px',font:'inherit',display:'flex',gap:'8px',alignItems:'center',justifyContent:'center',padding:'12px 8px',borderRadius:'12px',cursor:'pointer',backgroundColor:'rgba(30,41,59,0.6)',border:'1px solid rgba(148,163,184,0.12)',color:'#94a3b8'}}>
                  <ScrollText size={18} style={{flexShrink:0}} aria-hidden="true"/>
                  <span style={{fontSize:'11px',overflowWrap:'anywhere'}}>Договоры поставщиков</span>
                </button>
              )}
            </React.Fragment>
          ))}
        </div>
      </div>
    </>
  );
}
