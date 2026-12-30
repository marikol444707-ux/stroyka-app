import {createAuthActions} from './authActions';

describe('authActions cookie-only browser session', () => {
  const originalFetch = window.fetch;

  afterEach(() => {
    window.fetch = originalFetch;
    localStorage.clear();
  });

  test('ignores a late valid response after the user switches to a revoked invitation', async () => {
    let reply;
    const earlier = new Promise(resolve => { reply = resolve; });
    window.fetch = jest.fn().mockReturnValueOnce(earlier).mockResolvedValueOnce({
      ok: true, json: async () => ({valid: false, error: 'Приглашение отозвано', companyName: 'Старая компания'}),
    });
    const setRegInviteInfo = jest.fn();
    const setRegSupplierData = jest.fn();
    const actions = createAuthActions({API: '', setRegInviteInfo, setRegSupplierData});
    const previous = new AbortController();
    const pending = actions.checkInviteCode('FIRST', previous.signal);
    previous.abort();
    await actions.checkInviteCode('SECOND');
    reply({ok: true, json: async () => ({valid: true, role: 'поставщик', presetName: 'Другой поставщик'})});
    await pending;
    expect(setRegSupplierData).not.toHaveBeenCalled();
    expect(setRegInviteInfo.mock.calls).toEqual([[{valid: false, error: 'Приглашение отозвано'}]]);
  });

  test('a temporary connection error does not mark a code as revoked', async () => {
    window.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    const setRegInviteInfo = jest.fn();
    await createAuthActions({API: '', setRegInviteInfo}).checkInviteCode('TEST-ONLY');
    expect(setRegInviteInfo).toHaveBeenCalledWith(null);
  });

  test('accepts a successful cookie login without authToken and clears a legacy token', async () => {
    localStorage.setItem('authToken', 'legacy-token');
    const setUser = jest.fn();
    const setLoginError = jest.fn();
    window.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        id: 7,
        role: 'директор',
        email: 'director@example.test',
        authToken: 'server-compatibility-token',
      }),
    });
    const actions = createAuthActions({
      API: '',
      email: 'director@example.test',
      password: 'secret',
      setInitialDataLoaded: jest.fn(),
      setLoginError,
      setUser,
    });

    const result = await actions.handleLogin();

    expect(result).toEqual(expect.objectContaining({id: 7, role: 'директор'}));
    expect(result).not.toHaveProperty('authToken');
    expect(setLoginError).not.toHaveBeenCalledWith('Сервер не вернул токен входа');
    expect(setUser).toHaveBeenCalledWith(expect.objectContaining({id: 7, role: 'директор'}));
    expect(localStorage.getItem('authToken')).toBeNull();
    expect(JSON.parse(localStorage.getItem('user'))).toEqual(expect.objectContaining({id: 7, role: 'директор'}));
    expect(JSON.parse(localStorage.getItem('user'))).not.toHaveProperty('authToken');
  });
});

test('logout clears this user browser data and keeps the theme', () => {
  localStorage.setItem('darkMode', '1');
  localStorage.setItem('authToken', 'legacy-token');
  localStorage.setItem('activityLog', JSON.stringify([{ action: 'Чужая лента', user: 'Директор QA-02' }]));
  localStorage.setItem('actPayments', JSON.stringify([{ actId: 3 }]));
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 'директор', email: 'director@example.test', name: 'Директор' }));
  localStorage.setItem('stroyka.companyContext.v1.7', JSON.stringify({ mode: 'company', companyId: 2 }));
  localStorage.setItem('stroyka.private.v1.2.7.weatherLog', JSON.stringify([{ projectName: 'Свой объект' }]));
  localStorage.setItem('stroyka.private.v1.3.8.geoCheckins', JSON.stringify([{ userName: 'Другой' }]));
  window.fetch = jest.fn().mockResolvedValue({ ok: true });
  const setUser = jest.fn();
  createAuthActions({ API: '', setUser, setInitialDataLoaded: jest.fn() }).handleLogout();
  expect(localStorage.getItem('darkMode')).toBe('1');
  expect(localStorage.getItem('user')).toBeNull();
  expect(localStorage.getItem('authToken')).toBeNull();
  expect(localStorage.getItem('activityLog')).toBeNull();
  expect(localStorage.getItem('actPayments')).toBeNull();
  expect(localStorage.getItem('stroyka.private.v1.2.7.weatherLog')).toContain('Свой объект');
  expect(localStorage.getItem('stroyka.private.v1.3.8.geoCheckins')).toContain('Другой');
  expect(setUser).toHaveBeenCalledWith(null);
});

describe('supplier invitation registration', () => {
  const originalFetch = window.fetch;
  afterEach(() => { window.fetch = originalFetch; localStorage.clear(); });

  test('self signup submits only declared details and still requires the configured second factor',async()=>{
    const setUser=jest.fn(), setPage=jest.fn(), setLoginError=jest.fn();
    window.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({twoFactorSetupRequired:true})});
    const actions=createAuthActions({API:'/api',regName:'Контакт',regEmail:'signup@example.invalid',
      regPassword:'Synthetic-only!123',regCode:'',regSupplierData:{companyName:'Тест',inn:'1234567890',
        buyerInn:'1112223334',role:'директор',companyId:8,supplierId:9,bank:'Не передавать'},
      setUser,setPage,setLoginError});
    const consent={consentAccepted:true,consentVersion:'a',privacyAccepted:true,privacyVersion:'b',
      termsAccepted:true,termsVersion:'c'};
    await actions.handleRegister(consent);
    expect(window.fetch).not.toHaveBeenCalled();
    await actions.handleRegister({...consent,supplierSignup:true});
    expect(window.fetch).toHaveBeenCalledTimes(1);
    const [url,options]=window.fetch.mock.calls[0];
    expect(url).toBe('/api/register');
    expect(JSON.parse(options.body)).toEqual({...consent,code:'',supplierSignup:true,name:'Контакт',
      email:'signup@example.invalid',password:'Synthetic-only!123',companyName:'Тест',inn:'1234567890',buyerInn:'1112223334'});
    expect(setPage).toHaveBeenCalledWith('login');
    expect(setUser).not.toHaveBeenCalled();
  });

  test.each([409, 422])('refusal %s preserves the supplied draft and does not log in or retry', async status => {
    const draft = {companyName:'Мой поставщик',inn:'77 - 12345678',bank:'Ручной ввод банка'};
    const setUser = jest.fn(), setPage = jest.fn(), setRegSupplierData = jest.fn(), setLoginError = jest.fn();
    window.fetch = jest.fn().mockResolvedValue({ok:false,status,json:async()=>({detail:'Проверьте реквизиты приглашённого поставщика'})});
    const actions = createAuthActions({API:'/api',regName:'Контакт',regEmail:'test@local.invalid',
      regPassword:'Synthetic-only!123',regCode:'OLD-INVITATION',regInviteInfo:{role:'поставщик'},
      regSupplierData:draft,setUser,setPage,setRegSupplierData,setLoginError});
    await actions.handleRegister();
    expect(window.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(window.fetch.mock.calls[0][1].body)).toMatchObject(draft);
    expect(setLoginError).toHaveBeenCalledWith('Проверьте реквизиты приглашённого поставщика');
    expect(setUser).not.toHaveBeenCalled();
    expect(setPage).not.toHaveBeenCalled();
    expect(setRegSupplierData).not.toHaveBeenCalled();
    expect(draft).toEqual({companyName:'Мой поставщик',inn:'77 - 12345678',bank:'Ручной ввод банка'});
    expect(localStorage.getItem('user')).toBeNull();
  });
});

describe('first login profile', () => {
  afterEach(() => {
    window.fetch = undefined;
    jest.restoreAllMocks();
  });

  const setup = (profileData) => {
    window.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ userId: 8, fullName: profileData.fullName, profileCompleted: true }),
    });
    const setShowProfileForm = jest.fn();
    const actions = createAuthActions({
      API: '/api',
      consentChecked: false,
      profileData,
      refreshData: jest.fn().mockResolvedValue(undefined),
      setMasterProfile: jest.fn(),
      setShowProfileForm,
      user: { id: 8, name: 'Иван' },
    });
    return { actions, setShowProfileForm };
  };

  test('saves with only the name and phone', async () => {
    jest.spyOn(window, 'alert').mockImplementation(() => {});
    const { actions, setShowProfileForm } = setup({ fullName: 'Иван Петров', phone: '+7 900', inn: '', bankAccount: '' });
    await actions.saveProfile();
    expect(window.fetch).toHaveBeenCalledTimes(1);
    expect(window.fetch).toHaveBeenCalledWith('/api/master-profile', expect.objectContaining({ method: 'POST' }));
    expect(setShowProfileForm).toHaveBeenCalledWith(false);
    expect(window.alert).not.toHaveBeenCalled();
  });

  test('asks for the phone when it is empty and does not hide the other fields', async () => {
    jest.spyOn(window, 'alert').mockImplementation(() => {});
    const { actions } = setup({ fullName: 'Иван Петров', phone: '' });
    await actions.saveProfile();
    expect(window.fetch).not.toHaveBeenCalled();
    expect(window.alert).toHaveBeenCalledWith('Для первого входа укажите: телефон');
  });
});
