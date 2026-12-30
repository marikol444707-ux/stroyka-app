import React from 'react';
import { passwordTooShort, SHORT_PASSWORD_MESSAGE } from '../features/auth/passwordPolicy';
import LegalConsentCheckboxes from '../features/legal-consent/LegalConsentCheckboxes';
import {
  missingConsentMessage,
  PRIVACY_VERSION,
  SOGLASIE_ERP_VERSION,
  TERMS_VERSION,
} from '../features/legal-consent/consentVersions';

export default function RegisterPage({
  C,
  ROLE_LABELS,
  btnO,
  card,
  handleRegister,
  inp,
  loginError,
  regCode,
  regEmail,
  regInviteInfo,
  regName,
  regPassword,
  regSupplierData,
  setLoginError,
  setPage,
  setRegCode,
  setRegEmail,
  setRegName,
  setRegPassword,
  setRegSupplierData,
}) {
  const [signup, setSignup] = React.useState(false);
  const selfSignup = signup && !regCode && !regInviteInfo?.role;
  const checkingInvite = regInviteInfo?.checking === true;
  const invalidInvite = regInviteInfo?.valid === false;
  const isTeamInvite = Boolean(regInviteInfo?.supplierTeam);
  const isSupplierInvite = regInviteInfo?.role === 'поставщик' && !isTeamInvite;
  const isCompanyEmployeeInvite = Boolean(regInviteInfo?.role && regInviteInfo.role !== 'поставщик' && !isTeamInvite);
  const requisitesMismatch = isSupplierInvite && loginError === 'Реквизиты не совпадают с приглашённым поставщиком';
  const [repeatPassword, setRepeatPassword] = React.useState('');
  const [pdConsent, setPdConsent] = React.useState(false);
  const [privacyAccepted, setPrivacyAccepted] = React.useState(false);
  const [termsAccepted, setTermsAccepted] = React.useState(false);
  const consentsReady = pdConsent && privacyAccepted && termsAccepted;
  const submitRegistration = () => {
    if (invalidInvite || checkingInvite) return;
    if (typeof setLoginError === 'function') setLoginError('');
    const consentError = missingConsentMessage({
      consent: pdConsent,
      privacy: privacyAccepted,
      terms: termsAccepted,
    });
    if (consentError) {
      setLoginError(consentError);
      return;
    }
    if (passwordTooShort(regPassword)) {
      setLoginError(SHORT_PASSWORD_MESSAGE);
      return;
    }
    if ((isSupplierInvite || selfSignup) && repeatPassword !== regPassword) {
      setLoginError('Пароли не совпадают. Повторите пароль.');
      return;
    }
    if (selfSignup && (!regSupplierData.companyName?.trim() || !regSupplierData.inn?.trim())) {
      setLoginError('Заполните название и ИНН поставщика');
      return;
    }
    handleRegister({
      ...(selfSignup ? {supplierSignup:true} : {}),
      consentAccepted: true,
      consentVersion: SOGLASIE_ERP_VERSION,
      privacyAccepted: true,
      privacyVersion: PRIVACY_VERSION,
      termsAccepted: true,
      termsVersion: TERMS_VERSION,
    });
  };

  return (
    <div className="safe-page" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', backgroundColor: C.bg, '--safe-pad-top': '20px', '--safe-pad-x': '20px', '--safe-pad-bottom': '20px' }}>
      <div style={{ ...card, padding: '30px', width: isSupplierInvite ? '560px' : '420px', maxWidth: '100%', boxShadow: '0 20px 60px rgba(0,0,0,0.08)', maxHeight: '95vh', overflowY: 'auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '24px' }}>
          <div style={{ fontSize: '42px', marginBottom: '8px' }}>{isSupplierInvite ? '🏭' : '🏗️'}</div>
          <img src="/site-assets/brand/logo-c2.svg" alt="СтройКа" width="144" height="40" style={{ display: 'block', height: '40px', width: 'auto', margin: '0 auto' }} />
          <p style={{ color: C.textSec, fontSize: '13px', margin: '8px 0 0' }}>
            {isTeamInvite ? 'Присоединиться к команде поставщика' : (isSupplierInvite || selfSignup) ? 'Регистрация поставщика' : 'Регистрация по коду приглашения'}
          </p>
        </div>

        {regInviteInfo && regInviteInfo.role && (
          <div style={{ padding: '10px 12px', backgroundColor: C.successLight, border: '1.5px solid ' + C.successBorder, borderRadius: '8px', marginBottom: '14px', fontSize: '12px', color: C.text }}>
            ✅ Приглашение действительно — роль: <b>{isTeamInvite ? 'Менеджер поставщика' : ROLE_LABELS[regInviteInfo.role] || regInviteInfo.role}</b>
            {(isSupplierInvite ? regInviteInfo.presetName : regInviteInfo.companyName) && (
              <>
                <br />
                📛 Компания: <b>{isSupplierInvite ? regInviteInfo.presetName : regInviteInfo.companyName}</b>
              </>
            )}
            {regInviteInfo.presetCategory && (
              <>
                <br />
                📂 Категория: <b>{regInviteInfo.presetCategory}</b>
              </>
            )}
          </div>
        )}

        {!regCode && !regInviteInfo?.role && <button type="button" onClick={()=>{
          setSignup(value=>!value);
          setLoginError('');
          setRepeatPassword('');
        }}>{selfSignup ? 'У меня есть код приглашения' : 'Я поставщик без приглашения'}</button>}
        <input placeholder={isSupplierInvite || selfSignup ? 'ФИО контактного лица' : 'Ваше имя'} value={regName} onChange={(e) => setRegName(e.target.value)} style={inp} />
        <input type="email" placeholder="Email" value={regEmail} onChange={(e) => setRegEmail(e.target.value)} style={inp} />
        <input type="password" placeholder="Пароль (не короче 8 символов)" value={regPassword} onChange={(e) => setRegPassword(e.target.value)} style={inp} />
        {(isSupplierInvite || selfSignup) && <input type="password" autoComplete="new-password" placeholder="Повторите пароль" value={repeatPassword} onChange={e => setRepeatPassword(e.target.value)} style={inp} />}
        {!selfSignup && <input placeholder="КОД ПРИГЛАШЕНИЯ"  value={regCode} onChange={(e) => setRegCode(e.target.value.toUpperCase())} style={{ ...inp, letterSpacing: '4px', textAlign: 'center', fontSize: '18px', fontWeight: '700' }} />}
        {selfSignup && <>
          <input placeholder="Название поставщика" value={regSupplierData.companyName || ''} onChange={e=>setRegSupplierData({...regSupplierData,companyName:e.target.value})} style={inp}/>
          <input placeholder="ИНН поставщика" inputMode="numeric" value={regSupplierData.inn || ''} onChange={e=>setRegSupplierData({...regSupplierData,inn:e.target.value})} style={inp}/>
          <input placeholder="ИНН покупателя (необязательно)" inputMode="numeric" value={regSupplierData.buyerInn || ''} onChange={e=>setRegSupplierData({...regSupplierData,buyerInn:e.target.value})} style={inp}/>
          <p>Укажите ИНН покупателя, чтобы отправить ему заявку с вашим именем, почтой и реквизитами поставщика. Можно сделать это позже в разделе «Заказчики». Доступ появится после подтверждения покупателем.</p>
        </>}
        {invalidInvite && (
          <p role="alert" style={{ color: C.danger, fontSize: '14px', margin: '0 0 12px' }}>
            {regInviteInfo.error || 'Приглашение больше не действует'}
          </p>
        )}

        {isSupplierInvite && (
          <div style={{ marginTop: '12px', padding: '14px', backgroundColor: C.bg, border: '1.5px solid ' + C.border, borderRadius: '10px' }}>
            <b style={{ color: C.text, fontSize: '13px', display: 'block', marginBottom: '10px' }}>📋 Данные компании (можно заполнить позже в кабинете)</b>
            <input placeholder="Название компании *" value={regSupplierData.companyName} onChange={(e) => setRegSupplierData({ ...regSupplierData, companyName: e.target.value })} style={inp} />
            <div className="grid-2-mobile-1" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <input placeholder="ИНН" aria-describedby="supplier-invite-requisites-help" value={regSupplierData.inn} onChange={(e) => setRegSupplierData({ ...regSupplierData, inn: e.target.value })} style={{ ...inp, marginBottom: '8px' }} />
              <input placeholder="КПП" value={regSupplierData.kpp} onChange={(e) => setRegSupplierData({ ...regSupplierData, kpp: e.target.value })} style={{ ...inp, marginBottom: '8px' }} />
            </div>
            <input placeholder="ОГРН/ОГРНИП" aria-describedby="supplier-invite-requisites-help" value={regSupplierData.ogrn} onChange={(e) => setRegSupplierData({ ...regSupplierData, ogrn: e.target.value })} style={inp} />
            <p id="supplier-invite-requisites-help" style={{ fontSize: '12px', lineHeight: 1.5, color: C.textMuted, margin: '0 0 12px' }}>
              Укажите ИНН и ОГРН/ОГРНИП именно той организации, которой адресовано приглашение.
            </p>
            <input placeholder="Юридический адрес" value={regSupplierData.legalAddress} onChange={(e) => setRegSupplierData({ ...regSupplierData, legalAddress: e.target.value })} style={inp} />
            <input placeholder="Телефон" value={regSupplierData.phone} onChange={(e) => setRegSupplierData({ ...regSupplierData, phone: e.target.value })} style={inp} />
            <input placeholder="Банк" value={regSupplierData.bank} onChange={(e) => setRegSupplierData({ ...regSupplierData, bank: e.target.value })} style={inp} />
            <div className="grid-2-mobile-1" style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '8px' }}>
              <input placeholder="БИК" value={regSupplierData.bik} onChange={(e) => setRegSupplierData({ ...regSupplierData, bik: e.target.value })} style={{ ...inp, marginBottom: '8px' }} />
              <input placeholder="Расчётный счёт" value={regSupplierData.account} onChange={(e) => setRegSupplierData({ ...regSupplierData, account: e.target.value })} style={{ ...inp, marginBottom: '8px' }} />
            </div>
            <input placeholder="ФИО директора" value={regSupplierData.directorName} onChange={(e) => setRegSupplierData({ ...regSupplierData, directorName: e.target.value })} style={inp} />
            <input placeholder="Специализация (что поставляете)" value={regSupplierData.specialization} onChange={(e) => setRegSupplierData({ ...regSupplierData, specialization: e.target.value })} style={inp} />
            <p style={{ color: C.textMuted, fontSize: '11px', margin: 0 }}>Договор поставки и прайс-лист загрузите в личном кабинете после регистрации.</p>
          </div>
        )}

        {isCompanyEmployeeInvite && (
          <p style={{ marginTop: '12px', color: C.textSec, fontSize: '13px', lineHeight: 1.45 }}>
            Оператор ваших данных — <b>{regInviteInfo.companyName || 'компания, которая отправила приглашение'}</b>.
            Платформу предоставляет ИП Буцыкин Н. С. по поручению оператора.
          </p>
        )}

        <div style={{ color: C.textSec }}>
          <LegalConsentCheckboxes
            consentHref="/soglasie-erp.html"
            consentChecked={pdConsent}
            privacyChecked={privacyAccepted}
            termsChecked={termsAccepted}
            onConsentChange={setPdConsent}
            onPrivacyChange={setPrivacyAccepted}
            onTermsChange={setTermsAccepted}
          />
        </div>

        {loginError && <p role="alert" style={{ color: C.danger, fontSize: '13px', marginTop: '12px', marginBottom: 0 }}>
          {loginError}{requisitesMismatch && ' Сверьте ИНН и ОГРН/ОГРНИП с документами приглашённой организации. Если они верны, попросите отправителя проверить карточку поставщика и приглашение.'}
        </p>}

        <button onClick={submitRegistration} disabled={checkingInvite || invalidInvite || !consentsReady}
          style={{ ...btnO, ...((checkingInvite || invalidInvite || !consentsReady) ? {opacity: 0.6, cursor: 'not-allowed'} : {}), width: '100%', padding: '13px', justifyContent: 'center', fontSize: '15px', marginTop: '12px', marginBottom: '10px' }}>
          {checkingInvite ? 'Проверяем приглашение…' : 'Зарегистрироваться'}
        </button>

        <p style={{ textAlign: 'center', color: C.textSec, fontSize: '13px' }}>
          Уже есть аккаунт?{' '}
          <span onClick={() => { setPage('login'); setLoginError(''); }} style={{ color: C.accent, cursor: 'pointer', fontWeight: '600' }}>
            Войти
          </span>
        </p>
      </div>
    </div>
  );
}
