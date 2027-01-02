import { clearPrivateBrowserStorage } from '../app-shell/privateBrowserStorage';
import { clearLegacyBrowserAuthToken, normalizeStoredUser } from '../../utils/appRuntimeUtils';
import { passwordTooShort, REGISTRATION_CONSENT_VERSION, SHORT_PASSWORD_MESSAGE } from './passwordPolicy';
import { forgetProfileLater } from '../master-cabinet/profileLater';

export const createAuthActions = ({
  API,
  email,
  password,
  profileData,
  refreshData,
  regEmail,
  regCode,
  regInviteInfo,
  regName,
  regPassword,
  regSupplierData,
  setInitialDataLoaded,
  setLoginError,
  setMasterProfile,
  setEmail,
  setPage,
  setRegInviteInfo,
  setRegSupplierData,
  setShowProfileForm,
  setUser,
  user,
}) => {
  const readResponseJson = async (res) => {
    if (!res) return {};
    if (typeof res.text === 'function') {
      const raw = await res.text();
      try {
        return raw ? JSON.parse(raw) : {};
      } catch {
        return {detail: raw ? raw.slice(0, 180) : ''};
      }
    }
    if (typeof res.json === 'function') {
      try {
        return await res.json();
      } catch {
        return {};
      }
    }
    return {};
  };

  const persistLogin = (data) => {
    const publicUser = normalizeStoredUser(data);
    if (!publicUser?.role) throw new Error('сервер вернул пользователя без роли');
    clearLegacyBrowserAuthToken();
    localStorage.setItem('user', JSON.stringify(publicUser));
    if (typeof setInitialDataLoaded === 'function') setInitialDataLoaded(false);
    if (typeof setUser === 'function') setUser(publicUser);
    return publicUser;
  };

  const handleLogout = () => {
    fetch(API + '/logout', {method: 'POST', credentials: 'include'}).catch(() => {});
    clearPrivateBrowserStorage();
    localStorage.removeItem('authToken');
    localStorage.removeItem('user');
    if (typeof setInitialDataLoaded === 'function') setInitialDataLoaded(false);
    if (typeof setUser === 'function') setUser(null);
  };

  const handleLogin = async () => {
    try {
      const res = await fetch(API + '/login', {method: 'POST', credentials: 'include', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email: (email || '').trim().toLowerCase(), password: (password || '').trim()})});
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoginError(data.detail || 'Неверный email или пароль');
        return null;
      }
      if (data.twoFactorRequired || data.twoFactorSetupRequired) {
        setLoginError('');
        return data;
      }
      return persistLogin(data);
    } catch {
      setLoginError('Ошибка подключения к серверу');
      return null;
    }
  };

  const handleTwoFactorLogin = async ({mode, token, code}) => {
    let res;
    let data = {};
    try {
      const endpoint = mode === 'setup' ? '/login/2fa/setup-confirm' : '/login/2fa/verify';
      const body = mode === 'setup' ? {setupToken: token, code} : {challengeToken: token, code};
      res = await fetch(API + endpoint, {method: 'POST', credentials: 'include', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
      data = await readResponseJson(res);
    } catch (err) {
      return {ok: false, error: `Ошибка подключения к серверу: ${err?.message || 'проверьте интернет и обновите страницу'}`};
    }
    if (!res.ok) return {ok: false, error: data.detail || `Ошибка 2FA: сервер ответил ${res.status}`};
    try {
      data = persistLogin(data);
    } catch (err) {
      return {ok: false, error: `2FA подтверждена, но сессия не сохранена: ${err?.message || 'обновите страницу и войдите снова'}`};
    }
    return {ok: true, data};
  };

  const handleRegister = async (consent = {}) => {
    const selfSignup = consent?.supplierSignup === true && !regCode;
    if (!regName || !regEmail || !regPassword || (!regCode && !selfSignup)) {
      setLoginError('Заполните все поля');
      return;
    }
    if (passwordTooShort(regPassword)) {
      setLoginError(SHORT_PASSWORD_MESSAGE);
      return;
    }
    try {
      const body = {
        name: regName,
        email: regEmail,
        password: regPassword,
        code: regCode,
      };
      if (consent && typeof consent === 'object' && consent.consentAccepted === true) {
        body.consentAccepted = true;
        body.consentVersion = consent.consentVersion || REGISTRATION_CONSENT_VERSION;
        body.privacyAccepted = consent.privacyAccepted === true;
        body.privacyVersion = consent.privacyVersion;
        body.termsAccepted = consent.termsAccepted === true;
        body.termsVersion = consent.termsVersion;
      } else {
        const companyEmployeeInvite = Boolean(regInviteInfo?.role && regInviteInfo.role !== 'поставщик' && !regInviteInfo?.supplierTeam);
        if (!companyEmployeeInvite) {
          body.consentAccepted = true;
          body.consentVersion = REGISTRATION_CONSENT_VERSION;
        }
      }
      if (selfSignup) {
        body.supplierSignup = true;
        body.companyName = regSupplierData.companyName;
        body.inn = regSupplierData.inn;
        body.buyerInn = regSupplierData.buyerInn || '';
      } else if (regInviteInfo?.role === 'поставщик' && !regInviteInfo?.supplierTeam) {
        Object.assign(body, regSupplierData);
      }
      const res = await fetch(API + '/register', {method: 'POST', credentials: 'include', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
      if (!res.ok) {
        const err = await res.json();
        setLoginError(err.detail);
        return;
      }
      const data = await res.json();
      if (data.twoFactorRequired || data.twoFactorSetupRequired) {
        if (typeof setEmail === 'function') setEmail((regEmail || '').trim().toLowerCase());
        if (typeof setPage === 'function') setPage('login');
        setLoginError('Аккаунт создан. Войдите с этим email и завершите настройку 2FA.');
        return data;
      }
      return persistLogin(data);
    } catch {
      setLoginError('Ошибка подключения');
    }
  };

  const checkInviteCode = async (code, signal) => {
    if (!code || code.length < 4) {
      setRegInviteInfo(null);
      return;
    }
    try {
      const r = await fetch(API + '/invite-codes/' + encodeURIComponent(code) + '/info', {signal});
      const data = await r.json();
      if (signal?.aborted) return;
      if (r.ok && data?.valid === true) {
        setRegInviteInfo(data);
        if (data.role === 'поставщик') {
          setRegSupplierData(prev => ({...prev, companyName: data.presetName || '', category: data.presetCategory || ''}));
        }
      } else if (r.ok && data?.valid === false) {
        // Display the public reason only. Never retain identity from an invalid link.
        setRegInviteInfo({valid: false, error: typeof data.error === 'string' ? data.error : ''});
      } else {
        setRegInviteInfo(null);
      }
    } catch {
      if (!signal?.aborted) setRegInviteInfo(null);
    }
  };

  const saveProfile = async () => {
    const missing = [];
    if (!String(profileData.fullName || '').trim()) missing.push('ФИО');
    if (!String(profileData.phone || '').trim()) missing.push('телефон');
    if (missing.length) {
      alert('Для первого входа укажите: ' + missing.join(' и '));
      return;
    }
    const res = await fetch(API + '/master-profile', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...profileData, userId: user.id})});
    const result = await res.json().catch(() => null);
    if (!res.ok || !result) {
      alert(typeof result?.detail === 'string' ? result.detail : 'Не удалось сохранить профиль. Попробуйте ещё раз.');
      return;
    }
    setMasterProfile(result);
    forgetProfileLater(user.id);
    setShowProfileForm(false);
    await refreshData();
  };

  return {
    handleLogout,
    handleLogin,
    handleTwoFactorLogin,
    handleRegister,
    checkInviteCode,
    saveProfile,
  };
};
