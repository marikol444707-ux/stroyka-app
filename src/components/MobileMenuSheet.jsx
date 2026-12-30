import React from 'react';
import './MobileMenuSheet.css';
import { ScrollText } from 'lucide-react';
import { C as DEFAULT_C } from '../constants/uiTheme';
import { groupMenuItems, isMenuItemActive, showSupplierContractsShortcut } from './AppMenuItems';

import { openSupplierContractCheck } from '../features/supplier-payments/contractCheckPlace';

export default function MobileMenuSheet({showMobileMenu, setShowMobileMenu, menuItems, activePage, navigateTo, setActivePage, role, companyContext, C}) {
  const sheetRef = React.useRef(null);
  React.useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (showMobileMenu && sheet) {
      (sheet.querySelector('button') || sheet).focus({preventScroll:true});
    }
  }, [showMobileMenu]);

  if (!showMobileMenu) return null;
  const theme = C || DEFAULT_C;
  const items = Array.isArray(menuItems) ? menuItems : [];
  const showContracts = showSupplierContractsShortcut(items, role, companyContext);
  const closeMenu = typeof setShowMobileMenu === 'function' ? setShowMobileMenu : () => {};
  const openPage = typeof navigateTo === 'function' ? navigateTo : (typeof setActivePage === 'function' ? setActivePage : () => {});
  return (
    <>
      <div className="mobile-menu-backdrop" onMouseDown={e=>{e.preventDefault();closeMenu(false);}} style={{top:0,left:0,right:0,bottom:'var(--app-mobile-nav-height)',backgroundColor:'rgba(0,0,0,0.5)',zIndex:299}}/>
      <nav className="safe-sheet" id="mobile-sections" ref={sheetRef} tabIndex={-1} aria-label="Все разделы" style={{bottom:'var(--app-mobile-nav-height)',left:0,right:0,backgroundColor:theme.bgWhite,borderRadius:'16px 16px 0 0',paddingTop:'16px',paddingRight:'calc(16px + var(--safe-right))',paddingBottom:'16px',paddingLeft:'calc(16px + var(--safe-left))',zIndex:300,maxHeight:'min(60%, calc(100% - var(--app-mobile-nav-height)))',overflowY:'auto',boxShadow:'0 -8px 30px rgba(0,0,0,0.15)',borderTop:'1.5px solid '+theme.border,boxSizing:'border-box'}}>
        <div style={{textAlign:'center',marginBottom:'12px'}}><div style={{width:'36px',height:'4px',backgroundColor:theme.borderDark,borderRadius:'2px',margin:'0 auto'}}/></div>
        <div className="mobile-menu-grid">
          {groupMenuItems(items, role).map(group => (
            <React.Fragment key={group.id}>
              {!group.standalone ? <div style={{gridColumn:'1 / -1',fontSize:'12px',fontWeight:700,color:theme.textSec,marginTop:'6px'}}>{group.label}</div> : null}
              {group.items.map(m=>(
                <button type="button" key={m.id} aria-current={isMenuItemActive(m,activePage) ? 'page' : undefined} onClick={()=>{
                  openPage(m.id);
                  closeMenu(false);
                }} className={group.standalone ? 'mobile-menu-wide' : undefined}
                  style={{gridColumn:group.standalone?'1 / -1':undefined,minWidth:'44px', minHeight:'44px'}}>
                  {m.icon}
                  <span>{m.label}</span>
                </button>
              ))}
              {group.id === 'control' && showContracts && (
                <button type="button" onClick={()=>{openPage('accounting'); openSupplierContractCheck(); closeMenu(false);}}
                  className="mobile-menu-wide" style={{gridColumn:'1 / -1',minWidth:'44px', minHeight:'44px'}}>
                  <ScrollText size={18} style={{flexShrink:0}} aria-hidden="true"/>
                  <span>Договоры поставщиков</span>
                </button>
              )}
            </React.Fragment>
          ))}
        </div>
      </nav>
    </>
  );
}
