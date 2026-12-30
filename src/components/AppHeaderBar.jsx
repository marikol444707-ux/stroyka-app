import { RecordFocus } from '../features/navigation/RecordFocus';
import { crmNoticeActor, crmNoticeTarget } from '../features/crm/crmLeadLink';
import HeaderUnreadBadge from './HeaderUnreadBadge';
import {actSearchTarget} from '../features/accounting/accountingTabs';
import useCompanySearch from '../features/navigation/useCompanySearch';
import React from 'react';
import { Menu, MessageSquare, Search, Settings, X, Zap } from 'lucide-react';
import { C as DEFAULT_C } from '../constants/uiTheme';
import { CompanyContextSwitcher } from '../features/company-context';
import NotificationsDropdown from './NotificationsDropdown';
import { controlNavigationRole, menuPageLabel } from './AppMenuItems';

// Destinations returned by local navigation and company search.
const searchPages = ['projects', 'assignments', 'clients', 'warehouse', 'accounting', 'personnel'];

function searchCaption({subtitle, version}) {
  // Local document matches already carry the version in their searchable
  // subtitle. Remote matches generally supply it only as a separate field.
  if (!version) return subtitle;
  const label = 'версия ' + version;
  if (!subtitle) return label;
  return subtitle === label || String(subtitle).endsWith(' · ' + label)
    ? subtitle : subtitle + ' · ' + label;
}

export default function AppHeaderBar({
  C,
  activePage,
  isCompactHeader,
  isMobile,
  setSidebarVisible,
  allMenuItems,
  globalSearch,
  setGlobalSearch,
  setShowSearch,
  showSearch,
  searchResults,
  canAccess,
  navigateTo,
  inp,
  darkMode,
  setDarkMode,
  setShowQuickActions,
  user,
  openSystemStatus,
  setShowChatPanel,
  unreadMessagesCount,
  showNotifications,
  toggleNotifications,
  unreadNotifications,
  btnG,
  btnO,
  companyContext,
  myNotifications,
  notifications,
  markMyNotificationsRead,
  closeNotifications,
  getNotifPage,
  setShowNotifications,
  setNotifications,
  setUser,
  API,
}) {
  const theme = C || DEFAULT_C;
  const currentUser = user || {};
  const currentRole = currentUser.role || '';
  const menuList = Array.isArray(allMenuItems) ? allMenuItems : [];
  const touchCompact = typeof window !== 'undefined'
    && (window.visualViewport?.width || window.innerWidth || 0) < 1100
    && (
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
      || (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || ''))
    );
  const compact = Boolean(isCompactHeader || isMobile || touchCompact);
  const phoneLike = Boolean(isMobile || touchCompact);
  const canSearch = typeof canAccess === 'function' ? searchPages.some(page => canAccess(page)) : !phoneLike;
  const canSearchOnPhone = phoneLike && canSearch;
  const headerScope = JSON.stringify([activePage, currentUser.id, currentUser.companyId, currentRole, companyContext?.mode,
    companyContext?.selectedCompanyId, companyContext?.selectedCompany?.role]);
  const [searchScope, setSearchScope] = React.useState(null);
  const mobileSearch = canSearchOnPhone && searchScope === headerScope;
  const searchEnabled = canSearch && showSearch && (phoneLike ? mobileSearch : searchScope === null);
  const {rows:matches,status:searchStatus}=useCompanySearch(API,user,companyContext,globalSearch,searchEnabled,
    Array.isArray(searchResults) ? searchResults : []);
  // Company search can add matches after the local navigation limit is applied.
  const resultList = matches.filter(row =>
    (typeof canAccess !== 'function' || canAccess(row.page)) &&
    (row.recordType !== 'interim_act' || actSearchTarget(row, user, companyContext)));
  const openPage = typeof navigateTo === 'function' ? navigateTo : () => {};
  const [focus, setFocus] = React.useContext(RecordFocus);
  React.useEffect(() => {
    if (focus?.recordType === 'crm_lead' && activePage !== 'crm') setFocus?.(null);
  }, [activePage, focus, setFocus]);
  const openNotification = (page, notice) => {
    if (page !== 'crm' || notice?.type !== 'crm' || !String(notice.id).startsWith('crm:')) {
      return openPage(page, notice);
    }
    const target = crmNoticeTarget(notice, crmNoticeActor(user, companyContext, canAccess));
    if (!target) return;
    // General navigation resets the shared editor, including an unsaved CRM draft.
    if (activePage !== 'crm') openPage(page, notice);
    setFocus?.(target);
  };
  const openSidebar = typeof setSidebarVisible === 'function' ? setSidebarVisible : () => {};
  const changeGlobalSearch = typeof setGlobalSearch === 'function' ? setGlobalSearch : () => {};
  const toggleSearch = typeof setShowSearch === 'function' ? setShowSearch : () => {};
  const searchInput = React.useRef(null);
  const mobileToggle = React.useRef(null);
  const previousScope = React.useRef(headerScope);
  React.useLayoutEffect(() => {
    const changed = previousScope.current !== headerScope;
    previousScope.current = headerScope;
    // A desktop input stays mounted when the company or role changes.
    if ((!canSearch || changed) && (showSearch || globalSearch)) {
      setShowSearch?.(false);
      setGlobalSearch?.('');
    }
  }, [canSearch, headerScope, showSearch, globalSearch, setGlobalSearch, setShowSearch]);
  React.useLayoutEffect(() => {
    if (mobileSearch) searchInput.current?.focus();
    else if (searchScope !== null) {
      setSearchScope(null);
    }
  }, [mobileSearch, searchScope]);
  const closeTimer = React.useRef(null);
  const cancelClose = () => clearTimeout(closeTimer.current);
  React.useEffect(() => () => clearTimeout(closeTimer.current), [activePage]);
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => toggleSearch(false), 200);
  };
  const toggleMobileSearch = () => {
    cancelClose();
    toggleSearch(false);
    changeGlobalSearch('');
    setSearchScope(mobileSearch ? null : headerScope);
    if (mobileSearch) mobileToggle.current?.focus();
  };
  const onSearchKeyDown = event => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Escape' && (mobileSearch || showSearch)) {
      event.preventDefault();
      event.stopPropagation();
      if (mobileSearch) return toggleMobileSearch();
      searchInput.current?.focus();
      toggleSearch(false);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (!showSearch) {
      if (String(globalSearch || '').trim().length >= 2) {
        event.preventDefault();
        toggleSearch(true);
      }
      return;
    }
    // Move through the currently rendered results, including late company matches.
    const items = [searchInput.current, ...event.currentTarget.querySelectorAll('button')];
    if (items.length === 1) return;
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(items.indexOf(event.target) + step + items.length) % items.length]?.focus();
  };
  const toggleTheme = typeof setDarkMode === 'function' ? setDarkMode : () => {};
  const openQuickActions = typeof setShowQuickActions === 'function' ? setShowQuickActions : () => {};
  const openStatus = typeof openSystemStatus === 'function' ? openSystemStatus : () => {};
  const toggleChat = typeof setShowChatPanel === 'function' ? setShowChatPanel : () => {};
  const actionColor = darkMode ? '#75e3bd' : '#006b51';
  const headerButtonStyle = {
    padding: phoneLike ? '8px 10px' : '8px 12px',
    backgroundColor: theme.bgGray,
    border: '1.5px solid ' + theme.border,
    borderRadius: '10px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flex: '0 0 auto',
    minWidth: phoneLike ? '36px' : undefined,
    minHeight: phoneLike ? '36px' : undefined,
    color: theme.textSec,
  };

  // The dashboard has its own bell. A hidden header would still portal a second panel into document.body.
  if (activePage === 'dashboard') return null;

  return (
    <div className="app-header-bar safe-top-bar" style={{'--safe-pad-top':phoneLike?'6px':compact?'10px':'12px','--safe-pad-bottom':phoneLike?'6px':compact?'10px':'12px','--safe-pad-x':compact?'12px':'24px',backgroundColor:theme.bgWhite,borderBottom:'1.5px solid '+theme.border,display:'flex',alignItems:compact?'flex-start':'center',gap:phoneLike?'6px':compact?'8px':'15px',flexWrap:'wrap',flexShrink:0,boxShadow:'0 1px 3px rgba(0,0,0,0.04)',width:'100%',maxWidth:'100vw',minWidth:0,boxSizing:'border-box',overflow:phoneLike?'hidden':'visible',justifyContent:compact?'flex-start':'space-between'}}>
      <button aria-label="Открыть меню" onClick={()=>openSidebar(true)} title="Открыть меню" style={headerButtonStyle}><Menu size={18}/></button>
      <div style={{width:'8px',height:'32px',borderRadius:'4px',backgroundColor:actionColor,flexShrink:0,display:phoneLike?'none':'block'}}/>
      <h2 style={{margin:0,color:theme.text,fontSize:phoneLike?'17px':'18px',lineHeight:1.2,fontWeight:'700',flex:phoneLike?'1 1 0':compact?'1 1 calc(100% - 56px)':'1 1 auto',minWidth:0,alignSelf:'center',whiteSpace:phoneLike?'normal':'nowrap',overflow:'hidden',textOverflow:'ellipsis',overflowWrap:'anywhere',maxWidth:phoneLike?'calc(100vw - 92px)':'none'}}>{menuPageLabel(menuList, activePage, controlNavigationRole(user, companyContext))||'СтройКа'}</h2>
      {canSearchOnPhone && <button type="button" ref={mobileToggle} onClick={toggleMobileSearch}
        aria-expanded={mobileSearch} aria-label={mobileSearch ? 'Закрыть поиск' : 'Открыть поиск по компании'}
        style={{...headerButtonStyle,width:44,height:44,padding:0,backgroundColor:mobileSearch?'#05755b':theme.bgGray,
          color:mobileSearch?'#fff':darkMode?'#68e8bb':'#03664f'}}>
        {mobileSearch ? <X size={20}/> : <Search size={20}/>}
      </button>}
      {canSearch && <div onFocus={cancelClose} onBlur={phoneLike ? undefined : scheduleClose} onKeyDown={onSearchKeyDown}
        style={{flex:compact?'1 1 100%':'0 1 320px',maxWidth:compact?'none':'320px',position:'relative',order:compact?3:0,display:phoneLike&&!mobileSearch?'none':'block',minWidth:0}}>
        <Search size={15} style={{position:'absolute',left:'10px',top:phoneLike?'22px':'50%',transform:'translateY(-50%)',color:theme.textMuted}}/>
        <input ref={searchInput} aria-label="Поиск по компании" placeholder="Поиск..." value={globalSearch} onChange={e=>{changeGlobalSearch(e.target.value);toggleSearch(e.target.value.length>=2);}} style={{...inp,marginBottom:0,paddingLeft:'32px',minHeight:phoneLike?44:undefined,fontSize:phoneLike?'16px':'13px'}}/>
        {searchEnabled && String(globalSearch || '').trim().length >= 2 && !resultList.length &&
          <div role="status" style={{position:phoneLike?'static':'absolute',top:'100%',left:0,right:0,padding:12,background:theme.bgWhite,color:theme.text,zIndex:1000}}>{searchStatus}</div>}
        {searchEnabled && resultList.length > 0 && (
          <div role="group" aria-label="Результаты поиска" style={{position:phoneLike?'static':'absolute',top:'100%',left:0,right:0,backgroundColor:theme.bgWhite,border:'1.5px solid '+theme.border,borderRadius:'10px',boxShadow:'0 8px 25px rgba(0,0,0,0.1)',zIndex:1000,maxHeight:phoneLike?'min(35vh, 280px)':'280px',overscrollBehavior:'contain',overflowY:'auto',marginTop:'4px'}}>
            {resultList.map((r,i) => (
              <button type="button" key={[r.recordType,r.id,r.version,i].join(':')}
                onClick={()=>{if (phoneLike) setSearchScope(null);openPage(r.page, r);changeGlobalSearch('');toggleSearch(false);}}
                style={{width:'100%',minHeight:44,textAlign:'left',font:'inherit',background:'transparent',border:0,outlineOffset:'-3px',padding:'10px 15px',cursor:'pointer',borderBottom:'1px solid '+theme.border,display:'flex',gap:'10px',alignItems:'center'}}>
                <span aria-hidden="true" style={{fontSize:'16px'}}>{r.icon}</span>
                <span style={{minWidth:0,overflowWrap:'anywhere'}}>
                  <b style={{fontSize:'13px',color:theme.text}}>{r.title}</b>
                  <span style={{display:'block',color:theme.textSec,fontSize:'11px'}}>{searchCaption(r)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>}
      <div role="group" aria-label="Инструменты раздела" className={phoneLike ? 'app-tools-mobile' : undefined} style={{position:'relative',display:mobileSearch?'none':'flex',gap:phoneLike?'6px':'8px',alignItems:'center',justifyContent:phoneLike?'flex-start':'flex-end',flexWrap:'wrap',marginLeft:phoneLike?0:'auto',width:phoneLike?'100%':'auto',maxWidth:'100%',minWidth:0}}>
        <CompanyContextSwitcher C={theme} companyContext={companyContext} isMobile={phoneLike}/>
        <button aria-label={darkMode?'Светлая тема':'Тёмная тема'} onClick={()=>toggleTheme(d=>!d)} title={darkMode?'Светлая тема':'Тёмная тема'} style={{...headerButtonStyle,fontSize:'16px'}}>{darkMode?'☀️':'🌙'}</button>
        <button type="button" onClick={()=>openQuickActions(true)} title="Быстрые действия" aria-label="Быстрые действия" style={{...headerButtonStyle,backgroundColor:actionColor,border:'none',color:darkMode?'#0b1c1a':'#fff',fontWeight:'700',fontSize:'13px',gap:'4px'}}><Zap size={17}/><span style={{fontSize:'13px',display:phoneLike?'none':'inline'}}>Быстрые действия</span></button>
        {currentRole==='system_owner'&&<button onClick={openStatus} title='Статус системы' style={{...headerButtonStyle,gap:'5px',fontSize:phoneLike?'0':'12px',fontWeight:'700'}}><Settings size={17}/><span style={{display:phoneLike?'none':'inline'}}>Статус</span></button>}
        <button type="button" onClick={()=>toggleChat(s=>!s)} title="Чат"
          aria-label={unreadMessagesCount > 0 ? 'Чат, непрочитанных: ' + unreadMessagesCount : 'Чат'}
          style={{...headerButtonStyle,position:'relative'}}>
          <MessageSquare size={18} color={theme.textSec}/>
          <HeaderUnreadBadge count={unreadMessagesCount}/>
        </button>
        <NotificationsDropdown showNotifications={showNotifications} toggleNotifications={toggleNotifications} unreadNotifications={unreadNotifications} C={theme} btnG={btnG} btnO={btnO} myNotifications={myNotifications} notifications={notifications} markMyNotificationsRead={markMyNotificationsRead} closeNotifications={closeNotifications} navigateTo={openNotification} getNotifPage={getNotifPage} setShowNotifications={setShowNotifications} setNotifications={setNotifications} user={currentUser} setUser={setUser} API={API} companyId={companyContext?.selectedCompanyId} isMobile={phoneLike} showVkConnect/>
      </div>
    </div>
  );
}
