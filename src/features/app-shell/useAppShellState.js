import { useEffect, useRef, useState } from 'react';
import { API } from '../../api';
import { ROLES } from '../../constants/roles';
import { detectMobileLayout } from '../../constants/uiTheme';
import { restoreCookieSession } from '../auth/sessionRestore';
import {
  initialGuestPage,
  loadStoredUser,
  passwordResetLinkFromLocation,
  requestPushPermission,
} from '../../utils/appRuntimeUtils';
import { usesStandaloneCabinet } from './standaloneCabinet';
import { quickActionPageFor } from '../quick-actions/quickActionRegistry';
import { rememberCrmLeadFromLocation } from '../crm/crmLeadLink';
import { hydratePrivateSetters, privateScopeFromActor } from './privateBrowserStorage';

export function useResponsiveLayout() {
  const [isMobile, setIsMobile] = useState(detectMobileLayout);
  const [isCompactHeader, setIsCompactHeader] = useState(
    typeof window !== 'undefined' && window.innerWidth < 1180
  );

  useEffect(() => {
    const onResize = () => {
      setIsMobile(detectMobileLayout());
      setIsCompactHeader(window.innerWidth < 1180);
    };
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    onResize();
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, []);

  return { isMobile, isCompactHeader };
}

export function useDarkModeState() {
  const [darkMode, setDarkMode] = useState(
    typeof window !== 'undefined' && localStorage.getItem('darkMode') === '1'
  );

  useEffect(() => {
    if (typeof document !== 'undefined') document.documentElement.dataset.theme = darkMode ? 'dark' : 'light';
    try { localStorage.setItem('darkMode', darkMode ? '1' : '0'); } catch (e) {}
  }, [darkMode]);

  return [darkMode, setDarkMode];
}

export function useAuthEntryState() {
  const [user, setUser] = useState(loadStoredUser);
  const [sessionChecked, setSessionChecked] = useState(() => Boolean(loadStoredUser()) || initialGuestPage() === 'site');
  const [page, setPage] = useState(initialGuestPage);
  const [email, setEmail] = useState(() => passwordResetLinkFromLocation(
    typeof window === 'undefined' ? '' : window.location.search
  )?.email || '');
  const [password, setPassword] = useState('');
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regCode, setRegCode] = useState('');
  const [regInviteInfo, setRegInviteInfo] = useState(null);
  const [regSupplierData, setRegSupplierData] = useState({
    companyName: '',
    inn: '',
    kpp: '',
    ogrn: '',
    phone: '',
    legalAddress: '',
    bank: '',
    bik: '',
    account: '',
    directorName: '',
    category: '',
    specialization: '',
  });

  useInviteRouteEffect({ setRegCode, setPage });

  const [loginError, setLoginError] = useState(() => {
    try {
      if (typeof window !== 'undefined' && sessionStorage.getItem('accountDeletedNotice')) {
        sessionStorage.removeItem('accountDeletedNotice');
        return 'Аккаунт удалён. Вход закрыт, персональные данные профиля обезличены.';
      }
      if (typeof window !== 'undefined' && sessionStorage.getItem('authExpiredNotice')) {
        sessionStorage.removeItem('authExpiredNotice');
        return 'Сессия истекла, войдите снова';
      }
    } catch (e) {}
    return '';
  });

  useEffect(() => {
    if (loadStoredUser() || initialGuestPage() === 'site') {
      setSessionChecked(true);
      return undefined;
    }
    let cancelled = false;
    restoreCookieSession(API).then((result) => {
      if (cancelled) return;
      if (result.status === 'authenticated' && result.user) {
        setUser(result.user);
        setLoginError('');
      } else if (result.status === 'unavailable') {
        setLoginError('');
      }
      setSessionChecked(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return {
    email,
    loginError,
    sessionChecked,
    page,
    password,
    regCode,
    regEmail,
    regInviteInfo,
    regName,
    regPassword,
    regSupplierData,
    setEmail,
    setLoginError,
    setPage,
    setPassword,
    setRegCode,
    setRegEmail,
    setRegInviteInfo,
    setRegName,
    setRegPassword,
    setRegSupplierData,
    setUser,
    user,
  };
}

export function useShellOverlayState() {
  const [showAiChat, setShowAiChat] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [showQuickActions, setShowQuickActions] = useState(false);
  const [systemStatus, setSystemStatus] = useState(null);
  const [systemStatusLoading, setSystemStatusLoading] = useState(false);
  const [showSystemStatus, setShowSystemStatus] = useState(false);
  const [showChatPanel, setShowChatPanelRaw] = useState(false);
  const [companyChatInput, setCompanyChatInput] = useState('');
  const [showScanInvoice, setShowScanInvoice] = useState(false);
  const [showScannedInvoiceForm, setShowScannedInvoiceForm] = useState(false);
  const [showReceiveDialog, setShowReceiveDialog] = useState(false);
  const [scanningInvoice, setScanningInvoice] = useState(false);

  return {
    companyChatInput,
    scanningInvoice,
    setCompanyChatInput,
    setScanningInvoice,
    setShowAiChat,
    setShowChatPanelRaw,
    setShowMobileMenu,
    setShowQuickActions,
    setShowReceiveDialog,
    setShowScanInvoice,
    setShowScannedInvoiceForm,
    setShowSystemStatus,
    setSystemStatus,
    setSystemStatusLoading,
    showAiChat,
    showChatPanel,
    showMobileMenu,
    showQuickActions,
    showReceiveDialog,
    showScanInvoice,
    showScannedInvoiceForm,
    showSystemStatus,
    systemStatus,
    systemStatusLoading,
  };
}

export function useInviteRouteEffect({ setRegCode, setPage }) {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const supplierInvite = /^#supplierInvite=([A-F0-9]{20})$/.exec(window.location.hash);
      const code = params.get('invite') || supplierInvite?.[1];
      if (code) {
        const stored = loadStoredUser();
        if (!supplierInvite && stored && stored.role === 'поставщик') {
          window.sessionStorage.setItem('stroyka.supplierInviteCode', code.toUpperCase());
          window.history.replaceState({}, '', window.location.pathname);
          return;
        }
        setRegCode(code.toUpperCase());
        setPage('register');
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch (_) {}
  }, [setRegCode, setPage]);
}

export function useNotificationDismissEffect(setShowNotifications) {
  useEffect(() => {
    const handleOutside = (event) => {
      const target = event.target;
      if (target && typeof target.closest === 'function' && target.closest('[data-notification-root="1"]')) return;
      setShowNotifications(false);
    };
    const handleKey = (event) => {
      if (event.key === 'Escape') setShowNotifications(false);
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [setShowNotifications]);
}

export function useInviteCodeCheckEffect({
  checkInviteCode,
  regCode,
  setRegInviteInfo,
}) {
  useEffect(() => {
    if (!regCode || regCode.length < 4) {
      setRegInviteInfo(null);
      return undefined;
    }
    // Never keep an earlier company's details while another invitation is checked.
    setRegInviteInfo({checking: true});
    const controller = new AbortController();
    const timerId = setTimeout(() => {
      checkInviteCode(regCode, controller.signal);
    }, 400);
    return () => {
      clearTimeout(timerId);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regCode]);
}

export function useAuthenticatedAppBootstrapEffect({
  API,
  isMobile,
  loadMasterProfile,
  loadMobileInitial,
  mobileApiRequestsRef,
  mobileLoadedScopesRef,
  refreshData,
  setActivePage,
  setInitialDataLoaded,
  setPushEnabled,
  storageScope = null,
  storageSetters = {},
  user,
}) {
  const storageSettersRef = useRef(storageSetters);
  storageSettersRef.current = storageSetters;
  const scopeKey = [
    storageScope?.userId || user?.id || '',
    storageScope?.companyMode || storageScope?.mode || '',
    storageScope?.companyId || storageScope?.selectedCompanyId || '',
  ].join(':');
  useEffect(() => {
    const scope = (!user || usesStandaloneCabinet(user))
      ? { userId: null }
      : (storageScope || privateScopeFromActor(user, {}));
    hydratePrivateSetters(storageSettersRef.current, scope);
    // Company and user identity are the scope. Setter identities change every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, scopeKey]);

  useEffect(() => {
    if (!user) return undefined;
    const companyId = storageScope?.companyId;
    if (usesStandaloneCabinet(user)) {
      mobileLoadedScopesRef.current.clear();
      mobileApiRequestsRef.current.clear();
      setInitialDataLoaded?.(true);
      return undefined;
    }
    const companyMode = storageScope?.companyMode || storageScope?.mode || '';
    const contextLoading = storageScope?.loading === true;
    const contextReady = storageScope?.contextReady === true;
    const waitsForCompany = user.role !== 'поставщик';
    // Wait only while company context is unresolved. all_companies has no
    // selectedCompanyId, and a finished empty/error context must still boot.
    if (waitsForCompany && (contextLoading || (!companyId && companyMode !== 'all_companies' && !contextReady))) {
      return undefined;
    }

    mobileLoadedScopesRef.current.clear();
    mobileApiRequestsRef.current.clear();
    let active = true;
    const initialLoader = typeof loadMobileInitial === 'function' ? loadMobileInitial : refreshData;
    const loadFallbackTimer = typeof setInitialDataLoaded === 'function'
      ? setTimeout(() => setInitialDataLoaded(true), 15000)
      : null;
    const clearLoadFallback = () => {
      if (loadFallbackTimer) clearTimeout(loadFallbackTimer);
    };
    if (typeof initialLoader === 'function') {
      Promise.resolve(initialLoader())
        .catch((error) => {
          if (!active) return;
          console.error('initial app data load failed', error);
          if (typeof setInitialDataLoaded === 'function') setInitialDataLoaded(true);
        })
        .finally(clearLoadFallback);
    } else {
      if (typeof setInitialDataLoaded === 'function') setInitialDataLoaded(true);
      clearLoadFallback();
    }

    if (['мастер', 'субподрядчик', 'бригадир'].includes(user.role)) {
      if (typeof loadMasterProfile === 'function') loadMasterProfile();
      // A verified, permitted saved section may already be restored by useActivePage.
      setActivePage(page => ROLES[user.role].includes(page) ? page : 'works');
    }

    try {
      const params = new URLSearchParams(window.location.search || '');
      rememberCrmLeadFromLocation(window.location.search || '', window.sessionStorage);
      const quickAction = params.get('quickAction') || '';
      const targetPage = params.get('page') || quickActionPageFor(quickAction);
      if (targetPage) {
        setActivePage(targetPage);
        if (!quickAction) window.history.replaceState({}, '', window.location.pathname);
      }
    } catch (_) {}

    requestPushPermission().then(granted => {if (active) setPushEnabled(granted);});

    const pingOnline = async () => {
      try {
        await fetch(API + '/online', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            lastSeen: new Date().toISOString(),
          }),
        });
      } catch (_) {}
    };

    // External supplier accounts are not members of the buyer workforce.
    const pingInterval = user.role === 'поставщик' ? null : setInterval(pingOnline, 30000);
    if (pingInterval !== null) pingOnline();
    return () => {
      active = false;
      clearLoadFallback();
      clearInterval(pingInterval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, storageScope?.companyId, storageScope?.companyMode, storageScope?.loading, storageScope?.contextReady]);
}
