import HeaderUnreadBadge from './HeaderUnreadBadge';
import { RecordFocus } from '../features/navigation/RecordFocus';
import { askText } from '../utils/actionDialogs';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { AssignmentLink } from '../features/notifications/AssignmentLink';
import { markNotificationsRead } from '../utils/notificationUtils';
import { writePrivateJson } from '../features/app-shell/privateBrowserStorage';
import { createPortal } from 'react-dom';
import { Bell, X } from 'lucide-react';
import './NotificationsDropdown.css';

const HEADER_GAP = 8;
const BOTTOM_GAP = 12;

export function notificationPanelFrame({
  headerBottom = 0,
  anchorBottom = 0,
  offsetTop = 0,
  offsetLeft = 0,
  viewportWidth = 0,
  viewportHeight = 0,
  obstacleTop = null,
} = {}) {
  const shiftY = Number(offsetTop) || 0;
  const visualAnchor = Math.max(Number(headerBottom) || 0, Number(anchorBottom) || 0);
  const top = Math.ceil(visualAnchor + HEADER_GAP + shiftY);
  const layoutBottom = shiftY + (Number(viewportHeight) || 0);
  let limit = layoutBottom;
  let aboveObstacle = false;
  if (obstacleTop != null && Number.isFinite(Number(obstacleTop))) {
    const obstacle = Number(obstacleTop) + shiftY;
    if (obstacle > top + 80) {
      limit = Math.min(limit, obstacle);
      aboveObstacle = true;
    }
  }
  return {
    top,
    maxHeight: Math.max(0, Math.floor(limit - top - BOTTOM_GAP)),
    aboveObstacle,
    offsetLeft: Number(offsetLeft) || 0,
    viewportWidth: Math.max(0, Math.round(Number(viewportWidth) || 0)),
  };
}

export function mobileNotificationVars(frame) {
  if (!frame?.viewportWidth) return {};
  return {
    '--notification-viewport': `${frame.viewportWidth}px`,
    '--notification-offset-left': `${Math.round(frame.offsetLeft || 0)}px`,
    '--notification-top': `${frame.top}px`,
    '--notification-max-height': frame.aboveObstacle
      ? `${frame.maxHeight}px`
      : `calc(${frame.maxHeight}px - var(--safe-bottom, 0px))`,
  };
}

function readNotificationFrame(root) {
  const anchor = root.getBoundingClientRect();
  const header = typeof root.closest === 'function'
    ? root.closest('.app-header-bar, .safe-sticky-header')
    : null;
  const headerRect = header ? header.getBoundingClientRect() : null;
  const obstacle = typeof document !== 'undefined'
    ? document.querySelector('.mobile-bottom-nav, .master-cabinet-nav')
    : null;
  const obstacleRect = obstacle ? obstacle.getBoundingClientRect() : null;
  const viewport = window.visualViewport;
  return notificationPanelFrame({
    headerBottom: headerRect && headerRect.height > 0 ? headerRect.bottom : anchor.bottom,
    anchorBottom: anchor.bottom,
    offsetTop: viewport?.offsetTop || 0,
    offsetLeft: viewport?.offsetLeft || 0,
    viewportWidth: viewport?.width || window.innerWidth || 0,
    viewportHeight: viewport?.height || window.innerHeight || 0,
    obstacleTop: obstacleRect && obstacleRect.height > 0 ? obstacleRect.top : null,
  });
}

export default function NotificationsDropdown({
  showNotifications,
  toggleNotifications,
  unreadNotifications,
  C,
  btnG,
  btnO,
  myNotifications,
  notifications,
  markMyNotificationsRead,
  closeNotifications,
  navigateTo,
  getNotifPage,
  getDetail,
  setShowNotifications,
  setNotifications,
  user,
  setUser,
  API,
  companyId,
  isMobile = false,
  buttonStyle = {},
  bellSize = 18,
  dropdownWidth,
  dropdownRight,
  title = 'Уведомления',
  markAllText = 'Прочитать все',
  showVkConnect = false,
  emptyStyle = {},
}) {
  const [, setAssignmentLink] = React.useContext(AssignmentLink);
  const rootRef = useRef(null);
  const bellRef = useRef(null);
  const closeRef = useRef(null);
  const keyboardOpen = useRef(false);
  const panelId = React.useId();

  // The mobile panel is portaled outside the bell's tab order.
  useLayoutEffect(() => {
    if (showNotifications && keyboardOpen.current) {
      keyboardOpen.current = false;
      closeRef.current?.focus({preventScroll: true});
    }
  }, [showNotifications]);

  const [detailId, setDetailId] = useState(null);
  const detailBack = useRef(null);
  const detailSource = useRef(null);
  const dismiss = () => {
    if (typeof closeNotifications === 'function') closeNotifications();
    else setShowNotifications?.(false);
    bellRef.current?.focus({preventScroll: true});
  };
  const onKeyDown = event => {
    if (showNotifications && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (detailId != null) setDetailId(null);
      else dismiss();
    }
  };
  const onToggle = event => {
    keyboardOpen.current = !showNotifications && event.detail === 0;
    toggleNotifications?.(event);
  };
  const touchCompact = typeof window !== 'undefined'
    && (window.visualViewport?.width || window.innerWidth || 0) < 1100
    && (
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)')?.matches)
      || (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || ''))
    );
  const compactDropdown = isMobile || touchCompact;
  const [frame, setFrame] = useState(null);
  const fullListRaw = typeof myNotifications === 'function'
    ? myNotifications(notifications)
    : (Array.isArray(myNotifications) ? myNotifications : []);
  const selectedCompanyId = Number(companyId || user?.companyId);
  const fullList = (Array.isArray(fullListRaw) ? fullListRaw : []).filter(item => (
    !item?.companyId || !selectedCompanyId || Number(item.companyId) === selectedCompanyId
  ));
  const list = fullList.slice(0, compactDropdown ? 20 : 50);
  const selected = showNotifications && detailId != null && list.find(row => row.id === detailId);
  const detail = selected && getDetail?.(selected);
  const viewingDetail = Boolean(detail);
  useLayoutEffect(() => {
    if (viewingDetail) {
      detailBack.current?.focus();
    } else if (detailSource.current) {
      if (showNotifications) {
        const entry = detailSource.current.isConnected ? detailSource.current : closeRef.current;
        entry?.focus();
        entry?.scrollIntoView?.({ block: 'nearest' });
      }
      detailSource.current = null;
      setDetailId(null);
    }
  }, [showNotifications, viewingDetail]);
  const [focus, setFocus] = React.useContext(RecordFocus);
  const returnEntry = useRef(null);
  const returning = focus?.recordType === 'master_report_return' && focus.userId === user?.id;
  useLayoutEffect(() => {
    if (!showNotifications || !returning) return;
    // Position the bell before the portaled mobile sheet measures its anchor.
    bellRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
    const target = returnEntry.current || closeRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest' });
    setFocus(null);
  }, [showNotifications, returning, setFocus]);
  const width = dropdownWidth || '360px';
  const right = dropdownRight !== undefined ? dropdownRight : 0;

  useLayoutEffect(() => {
    if (!showNotifications || !compactDropdown) return undefined;
    const measure = () => {
      const root = rootRef.current;
      if (!root) return;
      const next = readNotificationFrame(root);
      setFrame((prev) => {
        if (
          prev
          && prev.top === next.top
          && prev.maxHeight === next.maxHeight
          && prev.aboveObstacle === next.aboveObstacle
          && prev.offsetLeft === next.offsetLeft
          && prev.viewportWidth === next.viewportWidth
        ) return prev;
        return next;
      });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      window.visualViewport?.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('scroll', measure);
    };
  }, [showNotifications, compactDropdown]);

  const markReadAndOpen = (n, source) => {
    const resolveNotifPage = typeof getNotifPage === 'function' ? getNotifPage : () => 'dashboard';
    if (n.companyId && selectedCompanyId && Number(n.companyId) !== selectedCompanyId) return;
    const inline = getDetail?.(n);
    if (inline) {
      detailSource.current = source;
      setDetailId(n.id);
    } else if (typeof navigateTo === 'function') {
      if (n.type === 'assignment' && n.taskId && n.companyId && n.recipientUserId === user?.id) {
        setAssignmentLink?.({id: n.taskId, companyId: n.companyId, userId: user.id});
      }
      navigateTo(resolveNotifPage(n.type), n);
    }
    if (!inline && typeof setShowNotifications === 'function') setShowNotifications(false);
    const sourceNotifications = Array.isArray(notifications) ? notifications : [];
    const updated = markNotificationsRead(sourceNotifications, [n]);
    if (typeof setNotifications === 'function') setNotifications(updated);
    writePrivateJson('notifications', updated);
  };

  const connectVk = async () => {
    const vkId = (await askText('Введите ваш ID ВКонтакте (число из vk.com/id12345):'));
    if (vkId && Number(vkId)) {
      fetch(API + '/vk-connect', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({vkId: Number(vkId), email: user.email})
      }).then(() => {
        const updated = {...user, vkId: Number(vkId)};
        setUser(updated);
        localStorage.setItem('user', JSON.stringify(updated));
        alert('ВК подключён!');
      });
    }
  };

  const dropdownStyle = compactDropdown
    ? mobileNotificationVars(frame)
    : {
        position: 'absolute',
        top: 'calc(100% + 8px)',
        right,
        width,
        maxHeight: '420px',
      };

  // Below the space needed for the header, connection controls and one row,
  // give the entire panel a single scrollbar and keep the messages first.
  const shortPanel = compactDropdown && frame != null && frame.maxHeight < 240;
  const vkControls = showVkConnect && (
    <div style={{padding:compactDropdown?'12px':'12px 18px',borderTop:'1.5px solid '+C.border,backgroundColor:C.bg,flex:'0 0 auto',minWidth:0,maxWidth:'100%',boxSizing:'border-box'}}>
      <p style={{fontSize:'11px',color:C.textSec,margin:'0 0 8px',overflowWrap:'anywhere'}}>📱 Уведомления в ВКонтакте:</p>
      {user.vkId ? <span style={{fontSize:'12px',color:C.success,overflowWrap:'anywhere'}}>✅ ВК подключён (ID: {user.vkId})</span> :
      <button type="button" onClick={connectVk} style={{...btnO,fontSize:'11px',padding:'5px 12px',width:'100%',maxWidth:'100%',boxSizing:'border-box',justifyContent:'center',whiteSpace:'normal'}}>Подключить ВК</button>}
    </div>
  );

  const panel = showNotifications ? (
    <div
      className={compactDropdown ? 'notification-panel-mobile' : undefined}
      data-notification-root="1"
      data-notification-panel="1"
      id={panelId}
      style={{
        ...dropdownStyle,
        ...(compactDropdown ? {position:'fixed', display:'flex', flexDirection:'column', boxSizing:'border-box', minWidth:0, right:'auto'} : null),
        backgroundColor: C.bgWhite,
        border: '1.5px solid ' + C.border,
        borderRadius: compactDropdown ? '16px' : '14px',
        boxShadow: '0 8px 40px rgba(0,0,0,0.18)',
        zIndex: compactDropdown ? 5000 : 3000,
        overflowX: 'hidden',
        overflowY: compactDropdown && !shortPanel ? 'hidden' : 'auto',
        overscrollBehavior: shortPanel ? 'contain' : undefined,
      }}
    >
      <div style={{padding:compactDropdown?'12px':'14px 18px',borderBottom:'1.5px solid '+C.border,display:'flex',justifyContent:'space-between',alignItems:'center',gap:'8px',flexWrap:compactDropdown?'wrap':'nowrap',flex:'0 0 auto',minWidth:0,maxWidth:'100%',boxSizing:'border-box'}}>
        <b style={{color:C.text,fontSize:compactDropdown?'13px':'14px',minWidth:0,flex:'1 1 auto',overflowWrap:'anywhere',...(compactDropdown?{whiteSpace:'normal'}:{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'})}}>{title}</b>
        <div style={{display:'flex',gap:'8px',alignItems:'center',marginLeft:'auto',flexWrap:'wrap',justifyContent:'flex-end',minWidth:0,maxWidth:'100%'}}>
          <button type="button" onClick={markMyNotificationsRead} style={{...btnG,fontSize:compactDropdown?'10px':'11px',padding:compactDropdown?'5px 9px':'3px 10px',whiteSpace:compactDropdown?'normal':'nowrap',maxWidth:'100%',boxSizing:'border-box'}}>{markAllText}</button>
          <button type="button" ref={closeRef} aria-label="Свернуть" onClick={dismiss} title="Свернуть" style={{...btnG,fontSize:'11px',padding:compactDropdown?'5px 8px':'3px 8px',display:'flex',alignItems:'center',justifyContent:'center',flex:'0 0 auto'}}><X size={13}/></button>
        </div>
      </div>
      {fullList.length===0&&<p style={{padding:'20px',textAlign:'center',color:C.textMuted,flex:'0 0 auto',...emptyStyle}}>Нет уведомлений</p>}
      {!shortPanel && vkControls}
      <div
        data-notification-list="1"
        style={shortPanel ? {flex: '0 0 auto'} : compactDropdown ? {overflowY:'auto',overflowX:'hidden',flex:'1 1 auto',minHeight:0,minWidth:0,maxWidth:'100%',WebkitOverflowScrolling:'touch',overscrollBehavior:'contain'}:undefined}
      >
        {detail && (
          <section aria-label={detail.title} style={{padding:12, color:C.text, fontSize:14, overflowWrap:'anywhere'}}>
            <button type="button" ref={detailBack} onClick={() => setDetailId(null)}
              style={{...btnG, minHeight:44, color:C.text, maxWidth:'100%'}}>К уведомлениям</button>
            <h3 style={{fontSize:14, margin:'12px 0 6px'}}>{detail.title}</h3>
            <strong>{detail.status}</strong>
            <p style={{color:C.textSec, margin:'6px 0'}}>{detail.caption}</p>
            <div>{detail.heading}</div>
          </section>
        )}
        {list.map(n=>(
          <button
            key={n.id}
            type="button"
            className="notification-entry"
            ref={returning && focus.id === n.id ? returnEntry : null}
            onClick={event => markReadAndOpen(n, event.currentTarget)}
            style={{
              display: detail ? 'none' : undefined,
              padding: compactDropdown ? '12px' : '12px 18px',
              borderBottom: '1px solid ' + C.border,
              backgroundColor: n.read ? 'transparent' : C.accentLight,
              color: C.text,
              fontSize: compactDropdown ? '12px' : '13px',
            }}
          >
            <span style={{display:'block', lineHeight:1.35, overflowWrap:'anywhere', wordBreak:'break-word', whiteSpace:'normal'}}>{n.text}</span>
            <span style={{display:'block', marginTop:'4px', fontSize:'11px', color:C.textMuted}}>{n.time}</span>
          </button>
        ))}
        {!detail&&fullList.length>list.length&&(
          <div style={{padding:'10px 18px',fontSize:'11px',color:C.textMuted,textAlign:'center',overflowWrap:'anywhere'}}>
            Показаны последние {list.length} из {fullList.length}
          </div>
        )}
      </div>
      {shortPanel && vkControls}
    </div>
  ) : null;

  return (
    <div ref={rootRef} onKeyDown={onKeyDown} data-notification-root="1" style={{position:'relative',display:'flex',alignItems:'center'}}>
      <button type="button" ref={bellRef} aria-controls={showNotifications ? panelId : undefined} title="Уведомления" aria-label={unreadNotifications > 0 ? 'Уведомления, непрочитанных: ' + unreadNotifications : 'Уведомления'} aria-expanded={Boolean(showNotifications)} onClick={onToggle} style={{position:'relative',padding:'8px',backgroundColor:C.bgGray,border:'1.5px solid '+C.border,borderRadius:'10px',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',...buttonStyle}}>
        <Bell size={bellSize} color={buttonStyle.color || C.textSec}/>
        <HeaderUnreadBadge count={unreadNotifications}/>
      </button>
      {panel && compactDropdown && typeof document !== 'undefined'
        ? createPortal(panel, document.body)
        : panel}
    </div>
  );
}
