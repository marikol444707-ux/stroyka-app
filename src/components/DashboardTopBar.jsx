import React from 'react';
import { useCompanyZone } from '../utils/moscowTime';
import { Zap, Bot, Menu, MessageSquare } from 'lucide-react';
import { C as DEFAULT_C } from '../constants/uiTheme';
import { CompanyContextSwitcher } from '../features/company-context';
import HeaderUnreadBadge from './HeaderUnreadBadge';
import NotificationsDropdown from './NotificationsDropdown';

export default function DashboardTopBar({
  C,
  setSidebarVisible,
  darkMode,
  setDarkMode,
  setShowChatPanel,
  unreadMessagesCount,
  setShowAiAssistant,
  showAiAssistant,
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
  navigateTo,
  getNotifPage,
  setShowNotifications,
  setNotifications,
  user,
  setUser,
  API,
  setShowQuickActions,
  emerald = false,
  dayTitle = 'Ваш рабочий день',
  isMobile = false,
}) {
  const zone = useCompanyZone();
  const noop = () => {};
  const safeFn = (fn, fallback = noop) => (typeof fn === 'function' ? fn : fallback);
  const [companyAiEnabled, setCompanyAiEnabled] = React.useState(null);
  React.useEffect(() => {
    if (!API || typeof fetch !== 'function' || process.env.NODE_ENV === 'test') return undefined;
    let cancelled = false;
    fetch(API + '/company/ai-feature', { credentials: 'include', cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data.enabled === 'boolean') setCompanyAiEnabled(data.enabled);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [API]);
  const theme = C || DEFAULT_C;
  const toggleSidebar = () => safeFn(setSidebarVisible)(true);
  const toggleTheme = () => safeFn(setDarkMode)((value) => !value);
  const toggleChat = () => safeFn(setShowChatPanel)((value) => !value);
  const toggleAi = () => safeFn(setShowAiAssistant)(!showAiAssistant);
  const openQuickActions = () => safeFn(setShowQuickActions)(true);
  const touchCompact = typeof window !== 'undefined'
    && (window.visualViewport?.width || window.innerWidth || 0) < 1100
    && (
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
      || (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || ''))
    );
  const phoneLike = isMobile || touchCompact;
  const iconButtonStyle = {
    padding: phoneLike ? '7px 9px' : '8px 10px',
    background: 'rgba(30,41,59,.78)',
    border: '1px solid rgba(148,163,184,.18)',
    borderRadius: '12px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: emerald ? 'currentColor' : '#94a3b8',
    flex: '0 0 auto',
    minWidth: emerald ? '44px' : (phoneLike ? '36px' : undefined),
    minHeight: phoneLike ? '36px' : undefined,
  };

  return (
    <div role="group" aria-label="Панель рабочего дня" className={phoneLike ? 'safe-sticky-header' : undefined} style={{...(phoneLike ? {'--safe-pad-top':'12px','--safe-pad-x':'0px','--safe-sticky-bg':'#0b1120',marginLeft:'-16px',marginRight:'-16px',paddingLeft:'16px',paddingRight:'16px'} : null),display:'flex',justifyContent:'space-between',alignItems:phoneLike?'flex-start':'center',marginBottom:phoneLike?'12px':'28px',flexWrap:'wrap',gap:phoneLike?'8px':'12px',width:phoneLike?'auto':'100%',minWidth:0,boxSizing:'border-box',overflow:phoneLike?'hidden':'visible'}}>
      <div style={{width:phoneLike?'100%':'auto',minWidth:0}}>
        {emerald ? <div className="day-title">
          <h1>{dayTitle}</h1>
          <span>{new Date().toLocaleDateString('ru-RU', {timeZone:zone, dateStyle:'long'})}</span>
        </div> : <>
        <h1 style={{fontSize:phoneLike?'23px':'28px',lineHeight:1.08,fontWeight:'800',letterSpacing:0,margin:0,color:'#f8fafc',overflowWrap:'anywhere'}}>Центр управления стройкой</h1>
        <p style={{color:'#94a3b8',margin:'6px 0 0',fontSize:phoneLike?'13px':'14px',lineHeight:1.35,overflowWrap:'anywhere'}}>Контроль объектов, финансов, склада и рисков</p>
        </>}
      </div>
      <div className={phoneLike ? 'dashboard-tools-mobile' : undefined} style={{display:'flex',gap:phoneLike?'6px':'10px',alignItems:'center',justifyContent:phoneLike?'flex-start':'flex-end',flexWrap:'wrap',width:phoneLike?'100%':'auto',minWidth:0}}>
        <CompanyContextSwitcher C={theme} companyContext={companyContext} dashboard isMobile={phoneLike}/>
        <button aria-label="Открыть меню" onClick={toggleSidebar} title="Открыть меню" style={iconButtonStyle}><Menu size={18}/></button>
        <button aria-label={darkMode?'Светлая тема':'Тёмная тема'} onClick={toggleTheme} title={darkMode?'Светлая тема':'Тёмная тема'} style={{...iconButtonStyle,fontSize:'16px'}}>{darkMode?'☀️':'🌙'}</button>
        <button type="button" title="Чат"
          aria-label={unreadMessagesCount > 0 ? 'Чат, непрочитанных: ' + unreadMessagesCount : 'Чат'}
          onClick={toggleChat} style={{...iconButtonStyle,position:'relative'}}>
          <MessageSquare size={18}/>
          <HeaderUnreadBadge count={unreadMessagesCount}/>
        </button>
        {companyAiEnabled !== false && <button aria-label="ИИ помощник" onClick={toggleAi} title="ИИ помощник" style={iconButtonStyle}><Bot size={18} color='#94a3b8'/></button>}
        <NotificationsDropdown showNotifications={showNotifications} toggleNotifications={toggleNotifications} unreadNotifications={unreadNotifications} C={theme} btnG={btnG} btnO={btnO} myNotifications={myNotifications} notifications={notifications} markMyNotificationsRead={markMyNotificationsRead} closeNotifications={closeNotifications} navigateTo={navigateTo} getNotifPage={getNotifPage} setShowNotifications={setShowNotifications} setNotifications={setNotifications} user={user} setUser={setUser} API={API} companyId={companyContext?.selectedCompanyId} isMobile={phoneLike} buttonStyle={iconButtonStyle}/>
        <button title="Быстрые действия" aria-label="Быстрые действия" onClick={openQuickActions} style={{background:'linear-gradient(135deg,#f97316,#ea580c)',border:'none',borderRadius:'12px',padding:phoneLike?'8px 12px':'10px 18px',minHeight:phoneLike?'36px':undefined,color:'white',fontWeight:'700',cursor:'pointer',fontSize:phoneLike?'12px':'13px',boxShadow:'0 8px 24px rgba(234,88,12,.35)',flex:'0 0 auto'}}>{phoneLike ? <Zap size={18}/> : 'Быстрые действия'}</button>
      </div>
    </div>
  );
}
