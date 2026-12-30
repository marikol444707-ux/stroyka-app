import React, {useEffect, useState} from 'react';
import { generateQR, passwordResetLinkFromLocation } from '../utils/appRuntimeUtils';
import { passwordTooShort, SHORT_PASSWORD_MESSAGE } from '../features/auth/passwordPolicy';

const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
const API = process.env.REACT_APP_API_URL || (isLocalHost ? 'http://localhost:8001' : '');

const LoginPage = ({email, setEmail, password, setPassword, handleLogin, handleTwoFactorLogin, loginError, setLoginError, setPage}) => {
  const noop = () => {};
  const changeEmail = typeof setEmail === 'function' ? setEmail : noop;
  const changePassword = typeof setPassword === 'function' ? setPassword : noop;
  const changeLoginError = typeof setLoginError === 'function' ? setLoginError : noop;
  const changePage = typeof setPage === 'function' ? setPage : noop;
  const runLogin = typeof handleLogin === 'function'
    ? handleLogin
    : async () => {
      changeLoginError('Форма входа ещё загружается. Обновите страницу и попробуйте снова.');
      return null;
    };
  const runTwoFactorLogin = typeof handleTwoFactorLogin === 'function'
    ? handleTwoFactorLogin
    : async () => ({ok:false,error:'Проверка 2FA ещё загружается. Обновите страницу и попробуйте снова.'});
  const presetReset = useState(() => passwordResetLinkFromLocation(
    typeof window === 'undefined' ? '' : window.location.search
  ))[0];
  const fromResetLink = Boolean(presetReset?.token);
  const [forgotMode, setForgotMode] = useState(fromResetLink);
  const [forgotStep, setForgotStep] = useState(fromResetLink ? 2 : 1);
  const [resetCode, setResetCode] = useState(presetReset?.token || '');
  const [newPass, setNewPass] = useState('');
  const [forgotMsg, setForgotMsg] = useState('');
  const [forgotErr, setForgotErr] = useState('');
  const [devCode, setDevCode] = useState('');
  const [twoFactor, setTwoFactor] = useState(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorErr, setTwoFactorErr] = useState('');

  const submitLogin = async () => {
    setTwoFactorErr('');
    const data = await runLogin();
    if (data?.twoFactorSetupRequired) {
      setTwoFactor({
        mode: 'setup',
        token: data.setupToken,
        manualKey: data.manualKey,
        otpauthUri: data.otpauthUri,
        name: data.name,
        email: data.email,
      });
      setTwoFactorCode('');
    } else if (data?.twoFactorRequired) {
      setTwoFactor({
        mode: 'login',
        token: data.challengeToken,
        name: data.name,
        email: data.email,
      });
      setTwoFactorCode('');
    }
  };

  const verifyTwoFactor = async () => {
    setTwoFactorErr('');
    const cleanCode = String(twoFactorCode || '').replace(/\D/g, '');
    if (!twoFactor || cleanCode.length !== 6) {
      setTwoFactorErr('Введите 6 цифр из приложения-аутентификатора');
      return;
    }
    const result = await runTwoFactorLogin({mode: twoFactor.mode, token: twoFactor.token, code: cleanCode});
    if (!result?.ok) setTwoFactorErr(result?.error || 'Неверный код 2FA');
  };

  useEffect(() => {
    if (!presetReset?.token || typeof window === 'undefined') return undefined;
    if (presetReset.email) changeEmail(presetReset.email);
    try {
      const next = new URL(window.location.href);
      next.searchParams.delete('passwordReset');
      if (presetReset.email) next.searchParams.delete('email');
      const search = next.searchParams.toString();
      window.history.replaceState({}, '', next.pathname + (search ? '?' + search : '') + next.hash);
    } catch (_) {}
    return undefined;
  }, [changeEmail, presetReset]);

  const requestReset = async () => {
    setForgotErr(''); setForgotMsg('');
    if(!email){setForgotErr('Введите email');return;}
    try {
      const res = await fetch(API+'/password-reset-request',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email})});
      const d = await res.json();
      if(!res.ok){setForgotErr(d.detail||'Ошибка');return;}
      setForgotStep(2);
      setForgotMsg(d.message||'Код сгенерирован');
      if(d._devCode) setDevCode(d._devCode);
    } catch(e){ setForgotErr('Ошибка соединения'); }
  };

  const doReset = async () => {
    setForgotErr(''); setForgotMsg('');
    if(!resetCode||!newPass){setForgotErr(fromResetLink ? 'Задайте новый пароль' : 'Заполни код и новый пароль');return;}
    if(passwordTooShort(newPass)){setForgotErr(SHORT_PASSWORD_MESSAGE);return;}
    try {
      const res = await fetch(API+'/password-reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,code:resetCode,newPassword:newPass})});
      const d = await res.json();
      if(!res.ok){setForgotErr(d.detail||'Ошибка');return;}
      setForgotStep(3);
      setForgotMsg('Пароль изменён. Войди с новым паролем.');
      changePassword(newPass);
    } catch(e){ setForgotErr('Ошибка соединения'); }
  };

  if (forgotMode) return (
    <div className="auth-screen" style={{width:'100vw',minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',padding:'20px',background:'radial-gradient(circle at 15% 10%,rgba(234,88,12,.18),transparent 28%),linear-gradient(135deg,#020617 0%,#0f172a 54%,#020617 100%)'}}>
      <div className="auth-card auth-card-compact" style={{width:'100%',maxWidth:'min(400px, calc(100vw - 24px))',borderRadius:'34px',background:'linear-gradient(145deg,rgba(15,23,42,.96),rgba(2,6,23,.96))',border:'1px solid rgba(148,163,184,.2)',padding:'32px 28px',color:'#e5e5ea'}}>
        <h2 style={{margin:'0 0 8px',fontSize:'22px',fontWeight:'800',color:'#fff'}}>🔑 Восстановление пароля</h2>
        <p style={{margin:'0 0 20px',fontSize:'13px',color:'#8e8e93'}}>{forgotStep===1?'Введи свой email — мы создадим код восстановления':forgotStep===2?(fromResetLink?'Ссылка подтверждена. Задайте новый пароль — его не видит сотрудник платформы.':'Введи 6-значный код и новый пароль'):'Готово!'}</p>
        {forgotStep===1&&(<div>
          <div style={{background:'#2c2c2e',borderRadius:'11px',padding:'11px 14px',marginBottom:'10px'}}>
            <span style={{fontSize:'11px',color:'#636366',display:'block',marginBottom:'2px'}}>E-mail</span>
            <input type='email' value={email} onChange={e=>changeEmail(e.target.value)} placeholder='you@stroyka.ru' style={{background:'none',border:'none',outline:'none',color:'#e5e5ea',fontSize:'14px',width:'100%'}}/>
          </div>
          <button onClick={requestReset} style={{width:'100%',padding:'15px 18px',borderRadius:'12px',border:'none',cursor:'pointer',background:'linear-gradient(135deg,#FF6000 0%,#FF8000 45%,#FF6A00 100%)',color:'white',fontSize:'15px',fontWeight:'700'}}>Получить код</button>
        </div>)}
        {forgotStep===2&&(<div>
          {devCode&&<div style={{padding:'10px 14px',borderRadius:'10px',background:'rgba(34,197,94,.12)',border:'1px solid rgba(34,197,94,.26)',color:'#86efac',fontSize:'12px',marginBottom:'10px'}}>🔧 Dev-режим: код <b style={{fontSize:'16px',letterSpacing:'2px'}}>{devCode}</b><br/><span style={{fontSize:'10px',opacity:0.7}}>В production код выдаётся через настроенный канал восстановления</span></div>}
          {!fromResetLink && <div style={{background:'#2c2c2e',borderRadius:'11px',padding:'11px 14px',marginBottom:'10px'}}>
            <span style={{fontSize:'11px',color:'#636366',display:'block',marginBottom:'2px'}}>Код восстановления (6 цифр)</span>
            <input type='text' value={resetCode} onChange={e=>setResetCode(e.target.value)} placeholder='123456' maxLength={6} style={{background:'none',border:'none',outline:'none',color:'#e5e5ea',fontSize:'18px',letterSpacing:'4px',width:'100%'}}/>
          </div>}
          <div style={{background:'#2c2c2e',borderRadius:'11px',padding:'11px 14px',marginBottom:'10px'}}>
            <span style={{fontSize:'11px',color:'#636366',display:'block',marginBottom:'2px'}}>Новый пароль (не короче 8 символов)</span>
            <input type='password' value={newPass} onChange={e=>setNewPass(e.target.value)} placeholder='••••••' style={{background:'none',border:'none',outline:'none',color:'#e5e5ea',fontSize:'14px',width:'100%'}}/>
          </div>
          <button onClick={doReset} style={{width:'100%',padding:'15px 18px',borderRadius:'12px',border:'none',cursor:'pointer',background:'linear-gradient(135deg,#FF6000 0%,#FF8000 45%,#FF6A00 100%)',color:'white',fontSize:'15px',fontWeight:'700'}}>Сменить пароль</button>
        </div>)}
        {forgotStep===3&&(<div>
          <div style={{padding:'14px 16px',borderRadius:'12px',background:'rgba(34,197,94,.12)',border:'1px solid rgba(34,197,94,.26)',color:'#86efac',fontSize:'14px',marginBottom:'14px'}}>✅ Пароль успешно изменён</div>
          <button onClick={()=>{setForgotMode(false);setForgotStep(1);setResetCode('');setNewPass('');setForgotMsg('');setForgotErr('');setDevCode('');}} style={{width:'100%',padding:'15px 18px',borderRadius:'12px',border:'none',cursor:'pointer',background:'linear-gradient(135deg,#FF6000 0%,#FF8000 45%,#FF6A00 100%)',color:'white',fontSize:'15px',fontWeight:'700'}}>Войти</button>
        </div>)}
        {forgotErr&&<p style={{color:'#fca5a5',fontSize:'13px',marginTop:'10px',padding:'10px',background:'rgba(239,68,68,.12)',borderRadius:'8px'}}>{forgotErr}</p>}
        {forgotMsg&&!forgotErr&&<p style={{color:'#86efac',fontSize:'12px',marginTop:'10px'}}>{forgotMsg}</p>}
        <button onClick={()=>{setForgotMode(false);setForgotStep(1);}} style={{marginTop:'14px',background:'none',border:'none',color:'#636366',fontSize:'13px',cursor:'pointer',width:'100%',textAlign:'center'}}>← Назад ко входу</button>
      </div>
    </div>
  );

  if (twoFactor) return (
    <div className="auth-screen" style={{width:'100vw',minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',padding:'20px',background:'radial-gradient(circle at 15% 10%,rgba(234,88,12,.18),transparent 28%),linear-gradient(135deg,#020617 0%,#0f172a 54%,#020617 100%)'}}>
      <div className="auth-card auth-card-compact" style={{width:'100%',maxWidth:'min(430px, calc(100vw - 24px))',borderRadius:'30px',background:'linear-gradient(145deg,rgba(15,23,42,.96),rgba(2,6,23,.96))',border:'1px solid rgba(148,163,184,.2)',padding:'28px',color:'#e5e5ea',boxShadow:'0 30px 100px rgba(0,0,0,.55)'}}>
        <h2 style={{margin:'0 0 8px',fontSize:'22px',fontWeight:'800',color:'#fff'}}>{twoFactor.mode === 'setup' ? '🛡️ Настройка 2FA' : '🛡️ Код 2FA'}</h2>
        <p style={{margin:'0 0 16px',fontSize:'13px',color:'#8e8e93',lineHeight:1.5}}>
          {twoFactor.mode === 'setup'
            ? 'Для директора, замов и бухгалтера включена обязательная двухфакторная защита. Добавьте ключ в Google Authenticator, Яндекс Ключ или другое TOTP-приложение.'
            : 'Введите 6-значный код из приложения-аутентификатора для завершения входа.'}
        </p>
        {twoFactor.mode === 'setup' && (
          <div style={{marginBottom:'14px'}}>
            <div style={{display:'flex',justifyContent:'center',marginBottom:'12px'}}>
              <div style={{background:'#fff',padding:'10px',borderRadius:'14px'}}>
                <img src={generateQR(twoFactor.otpauthUri, 180)} alt='QR 2FA' style={{display:'block',width:'180px',height:'180px'}}/>
              </div>
            </div>
            <div style={{background:'#252527',border:'1px solid #3a3a3c',borderRadius:'12px',padding:'12px',marginBottom:'10px'}}>
              <span style={{fontSize:'11px',color:'#8e8e93',display:'block',marginBottom:'5px'}}>Ручной ключ</span>
              <code style={{fontSize:'13px',color:'#fbbf24',wordBreak:'break-all',letterSpacing:'1px'}}>{twoFactor.manualKey}</code>
              <button onClick={()=>navigator.clipboard?.writeText(twoFactor.manualKey).catch(()=>{})} style={{marginTop:'8px',width:'100%',padding:'8px',borderRadius:'9px',border:'1px solid #3a3a3c',background:'#2c2c2e',color:'#e5e5ea',cursor:'pointer'}}>Скопировать ключ</button>
            </div>
          </div>
        )}
        <div style={{background:'#2c2c2e',borderRadius:'11px',padding:'11px 14px',marginBottom:'10px'}}>
          <span style={{fontSize:'11px',color:'#636366',display:'block',marginBottom:'2px'}}>Код из приложения</span>
          <input type='text' inputMode='numeric' autoFocus value={twoFactorCode} onChange={e=>setTwoFactorCode(e.target.value.replace(/\D/g, '').slice(0, 6))} onKeyDown={e=>e.key==='Enter'&&verifyTwoFactor()} placeholder='123456' maxLength={6} style={{background:'none',border:'none',outline:'none',color:'#e5e5ea',fontSize:'22px',letterSpacing:'6px',width:'100%'}}/>
        </div>
        {twoFactorErr&&<div style={{padding:'10px 14px',borderRadius:'10px',background:'rgba(239,68,68,.12)',border:'1px solid rgba(239,68,68,.26)',color:'#fca5a5',fontSize:'13px',marginBottom:'10px'}}>{twoFactorErr}</div>}
        <button onClick={verifyTwoFactor} style={{width:'100%',padding:'15px 18px',borderRadius:'12px',border:'none',cursor:'pointer',background:'linear-gradient(135deg,#FF6000 0%,#FF8000 45%,#FF6A00 100%)',color:'white',fontSize:'15px',fontWeight:'700',marginBottom:'10px'}}>
          {twoFactor.mode === 'setup' ? 'Включить 2FA и войти' : 'Подтвердить вход'}
        </button>
        <button onClick={()=>{setTwoFactor(null);setTwoFactorCode('');setTwoFactorErr('');changePassword('');}} style={{width:'100%',padding:'12px',borderRadius:'12px',border:'1px solid #3a3a3c',background:'#252527',cursor:'pointer',color:'#aeaeb2',fontSize:'13px',fontWeight:'500'}}>Вернуться ко входу</button>
      </div>
    </div>
  );

  return (
    <div className="auth-screen" style={{position:'relative',overflow:'clip',width:'100vw',minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',padding:'20px',background:'radial-gradient(circle at 15% 10%,rgba(234,88,12,.18),transparent 28%),linear-gradient(135deg,#020617 0%,#0f172a 54%,#020617 100%)'}}>
      <button className="safe-edge-button" onClick={()=>{changePage('site');changeLoginError('');}} style={{position:'fixed',top:'18px',left:'18px',zIndex:2,padding:'10px 14px',borderRadius:'12px',border:'1px solid rgba(255,255,255,.18)',background:'rgba(15,23,42,.72)',color:'#e5e7eb',fontSize:'13px',fontWeight:'700',cursor:'pointer',backdropFilter:'blur(12px)'}}>На сайт СтройКа</button>
      <div style={{position:'absolute',width:'260px',height:'260px',borderRadius:'50%',background:'rgba(234,88,12,.35)',filter:'blur(70px)',top:'-90px',left:'-70px',pointerEvents:'none'}}/>
      <div style={{position:'absolute',width:'260px',height:'260px',borderRadius:'50%',background:'rgba(59,130,246,.18)',filter:'blur(70px)',bottom:'-90px',right:'-70px',pointerEvents:'none'}}/>
      <div className="auth-card" style={{width:'100%',maxWidth:'min(400px, calc(100vw - 24px))',position:'relative',overflow:'hidden',borderRadius:'34px',background:'linear-gradient(145deg,rgba(15,23,42,.96),rgba(2,6,23,.96))',border:'1px solid rgba(148,163,184,.2)',boxShadow:'0 30px 100px rgba(0,0,0,.55)'}}>
        <div style={{position:'relative',height:'180px',padding:'24px 28px 0',overflow:'hidden',background:'transparent'}}>
          <div style={{position:'absolute',top:0,right:0,width:'200px',height:'180px',pointerEvents:'none'}}>
            <svg width="200" height="180" viewBox="0 0 200 180" fill="none">
              <defs>
                <linearGradient id="beam" x1="0%" y1="100%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#FF6A00" stopOpacity="0"/>
                  <stop offset="60%" stopColor="#FF8C30" stopOpacity="0.9"/>
                  <stop offset="100%" stopColor="#FF6A00" stopOpacity="0"/>
                </linearGradient>
                <filter id="glow1"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
              </defs>
              <line x1="60" y1="200" x2="200" y2="10" stroke="url(#beam)" strokeWidth="3" filter="url(#glow1)"/>
              <polyline points="185,6 198,6 198,30" stroke="#FF6A00" strokeOpacity="0.55" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <p style={{fontSize:'10px',letterSpacing:'1.5px',color:'#5a5a5e',textTransform:'uppercase',fontWeight:'500',marginBottom:'8px',position:'relative',zIndex:2}}>СИСТЕМА УПРАВЛЕНИЯ СТРОИТЕЛЬСТВОМ</p>
          <img src="/site-assets/brand/logo-c2-dark.svg" alt="СтройКа" width="158" height="44" style={{display:'block',height:'44px',width:'auto',position:'relative',zIndex:2}} />
        </div>
        <div style={{padding:'16px 28px 28px'}}>
          <div style={{background:'#2c2c2e',borderRadius:'11px',padding:'11px 14px 11px 14px',marginBottom:'10px'}}>
            <span style={{fontSize:'11px',color:'#636366',display:'block',marginBottom:'2px'}}>E-mail</span>
            <input type="email" name="username" autoComplete="username" placeholder="E-mail" value={email} onChange={e=>changeEmail(e.target.value)} onKeyDown={e=>e.key==='Enter'&&submitLogin()} style={{background:'none',border:'none',outline:'none',color:'#e5e5ea',fontSize:'14px',width:'100%'}}/>
          </div>
          <div style={{background:'#2c2c2e',borderRadius:'11px',padding:'11px 14px',marginBottom:'10px'}}>
            <span style={{fontSize:'11px',color:'#636366',display:'block',marginBottom:'2px'}}>Пароль</span>
            <input type="password" placeholder="••••••••" value={password} onChange={e=>changePassword(e.target.value)} onKeyDown={e=>e.key==='Enter'&&submitLogin()} style={{background:'none',border:'none',outline:'none',color:'#e5e5ea',fontSize:'14px',width:'100%'}}/>
          </div>
          {loginError&&<div style={{padding:'10px 14px',borderRadius:'10px',background:'rgba(239,68,68,.12)',border:'1px solid rgba(239,68,68,.26)',color:'#fca5a5',fontSize:'13px',marginBottom:'10px'}}>{loginError}</div>}
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px',flexWrap:'wrap',padding:'8px 0 14px'}}>
            <button onClick={()=>{setForgotMode(true);changeLoginError('');}} style={{minHeight:40,fontSize:'13px',color:'#FF6A00',fontWeight:'500',background:'none',border:'none',cursor:'pointer',marginLeft:'auto',whiteSpace:'nowrap'}}>Забыли пароль?</button>
          </div>
          <button onClick={submitLogin} style={{width:'100%',padding:'15px 18px',borderRadius:'12px',border:'none',cursor:'pointer',background:'linear-gradient(135deg,#FF6000 0%,#FF8000 45%,#FF6A00 100%)',display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:'12px',boxShadow:'0 4px 24px rgba(255,100,0,0.45)'}}>
            <span style={{color:'#fff',fontSize:'15px',fontWeight:'700'}}>Войти в систему</span>
            <div style={{width:'30px',height:'30px',borderRadius:'50%',background:'rgba(255,255,255,0.18)',display:'flex',alignItems:'center',justifyContent:'center',color:'white',fontSize:'16px'}}>→</div>
          </button>
          <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'10px'}}>
            <div style={{flex:1,height:'1px',background:'#2c2c2e'}}/>
            <span style={{fontSize:'11px',color:'#3a3a3c',letterSpacing:'1.5px'}}>или</span>
            <div style={{flex:1,height:'1px',background:'#2c2c2e'}}/>
          </div>
          <button aria-labelledby="invite-entry-label" aria-describedby="supplier-entry-description"
            onClick={()=>{changePage('register');changeLoginError('');}} style={{width:'100%',padding:'14px',borderRadius:'12px',border:'1px solid #3a3a3c',background:'#252527',cursor:'pointer',color:'#aeaeb2',fontSize:'13px',fontWeight:'500',marginBottom:'12px'}}>
            <span id="invite-entry-label">Вход по коду</span>{' '}
            <span id="supplier-entry-description">или регистрация поставщика</span>
          </button>
          <a href="/app?newCompany=1" style={{display:'block',color:'#ff9d59',textAlign:'center',margin:'0 0 14px'}}>Подключить компанию</a>
          <div style={{background:'#252527',borderRadius:'13px',padding:'14px 16px',display:'flex',alignItems:'center',justifyContent:'space-between',gap:'14px'}}>
            <div>
              <div style={{fontSize:'14px',fontWeight:'700',color:'#fff',marginBottom:'4px'}}>Ваши данные<br/>под защитой</div>
              <div style={{fontSize:'11px',color:'#636366',lineHeight:1.5}}>Современные технологии шифрования</div>
            </div>
            <div style={{width:'60px',height:'60px',borderRadius:'14px',background:'linear-gradient(145deg,#162a52,#0d1e3d)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,boxShadow:'0 4px 20px rgba(20,70,180,0.4)'}}>
      <svg width="32" height="36" viewBox="0 0 36 42" fill="none">
        <defs><linearGradient id="sg" x1="8" y1="2" x2="28" y2="42"><stop offset="0%" stopColor="#2a5cbf"/><stop offset="100%" stopColor="#0d1e40"/></linearGradient></defs>
        <path d="M18 2L3 8v12c0 9 6.5 17.4 15 19.5C27.5 37.4 33 29 33 20V8L18 2z" fill="url(#sg)" stroke="#3a6abf" strokeWidth="1.2"/>
        <path d="M12 20.5l4.5 4.5 8-9" stroke="#5aabff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
