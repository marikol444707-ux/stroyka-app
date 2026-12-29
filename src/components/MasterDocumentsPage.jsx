import { isDailyReport, actRemaining, actAdvance, actRetention, actToolDeduction, actLabel, isDraftAct, isReviewedAct, actPlanAmount } from '../utils/actSettlement';
import React, { useState } from 'react';
import { consentVariantOf } from '../constants/pdConsentText';
import { useCompanyPdContext } from '../features/pd-consent/useCompanyPdContext';
import { CheckCircle, Eye, Printer, Upload } from 'lucide-react';
import ProjectHiddenWorksActSignatureModal from './ProjectHiddenWorksActSignatureModal';
import { formatRuDate } from '../utils/ruDate';
import { formatRub } from '../utils/formatMoney';
import { profileForDocument, profileNeedsReveal } from '../utils/personalDataAccess';
import { performerMissingRequisites } from '../utils/performerUtils';

function actPeriod(act) {
  const start = formatRuDate(act.periodStart);
  const end = formatRuDate(act.periodEnd);
  if (start && end) return start === end ? start : start + ' — ' + end;
  if (start) return 'с ' + start;
  if (end) return 'по ' + end;
  return 'период не указан';
}

export default function MasterDocumentsPage({
  API,
  C,
  btnB,
  btnO,
  buildActContent,
  buildContractContent,
  buildHiddenActContent,
  card,
  doPrint,
  fileSrc,
  hiddenActs = [],
  editingHiddenAct,
  masterProfile,
  masterProfiles,
  myActs,
  myContract,
  myContractItems = [],
  myTools,
  pdConsents,
  PD_CONSENT_TEXT,
  refreshData,
  setEditingHiddenAct,
  setHiddenActs,
  showPreview,
  uploadPhoto,
  user,
  btnG,
  inp,
}) {
  const pdContext = useCompanyPdContext(API);
  const [consentError, setConsentError] = useState('');
  const [consentSaving, setConsentSaving] = useState(false);
  const consentSubject = {
    ...(masterProfile || {}),
    fullName: masterProfile?.fullName || user.name,
    passport: masterProfile?.passport || '',
    inn: masterProfile?.inn || '',
  };
  const consentHtml = PD_CONSENT_TEXT(consentSubject, pdContext);
  const consent = pdConsents.find((item) => item.userId === user.id);
  const actorKey = String(user.name || '').trim().toLowerCase();
  const normalizedContract = myContract ? {
    ...myContract,
    contractNumber: myContract.contractNumber || myContract.contract_number || myContract.number || myContract.id || '',
    contractType: myContract.contractType || myContract.contract_type || myContract.contractorType || 'Договор субподряда',
    project: myContract.project || myContract.projectName || myContract.project_name || '',
  } : null;
  const currentUserId = Number(user.id);
  const ownProfile = masterProfile && Number(masterProfile.userId ?? masterProfile.user_id) === currentUserId
    ? masterProfile
    : null;
  const contractProfile = ownProfile || (masterProfiles || []).find((item) => (
    Number(item.userId ?? item.user_id) === currentUserId
  )) || null;
  const myHiddenActs = (hiddenActs || []).filter((act) => {
    const names = [act.brigade, act.signedContractor, act.signedSubcontractor]
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean);
    return names.includes(actorKey);
  });

  return (
    <div>
      <h3 style={{ color: C.text, marginBottom: '20px', fontSize: '18px', fontWeight: '700' }}>Мои документы</h3>
      <div style={{ ...card, padding: '20px', marginBottom: '15px' }}>
        <h4 style={{ color: C.text, marginBottom: '10px', fontSize: '14px', fontWeight: '600' }}>📋 Согласие на обработку ПД</h4>
        <div style={{alignItems:'center', display: 'flex', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' }}>
          <button onClick={() => {
            const open = (full) => showPreview(PD_CONSENT_TEXT({
              fullName: full?.fullName || user.name,
              passport: full?.passport || '',
              inn: full?.inn || '',
            }, pdContext), 'Согласие на ПД');
            if (!profileNeedsReveal(contractProfile || masterProfile)) {
              showPreview(consentHtml, 'Согласие на ПД');
              return;
            }
            profileForDocument(API, contractProfile || masterProfile, 'consent').then(open).catch((error) => {
              alert(error.message || 'Не удалось подготовить согласие');
            });
          }} style={btnB}>
            <Eye size={14} />
            Просмотр
          </button>
          <button onClick={() => {
            const open = (full) => doPrint(PD_CONSENT_TEXT({
              fullName: full?.fullName || user.name,
              passport: full?.passport || '',
              inn: full?.inn || '',
            }, pdContext));
            if (!profileNeedsReveal(contractProfile || masterProfile)) {
              doPrint(consentHtml);
              return;
            }
            profileForDocument(API, contractProfile || masterProfile, 'consent').then(open).catch((error) => {
              alert(error.message || 'Не удалось подготовить согласие');
            });
          }} style={btnO}>
            <Printer size={14} />
            Распечатать
          </button>
        </div>
        {consentError && <p role="alert" style={{color: C.danger}}>{consentError}</p>}
        {consent?.scanUrl ? (
          <div style={{ backgroundColor: C.successLight, border: '1.5px solid ' + C.successBorder, padding: '10px', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '10px' }}>
            <CheckCircle size={16} color={C.success} />
            <span style={{ color: C.success, fontSize: '13px' }}>Скан загружен</span>
          </div>
        ) : (
          <label style={{ cursor: 'pointer', backgroundColor: C.infoLight, padding: '10px', borderRadius: '8px', fontSize: '13px', color: C.info, border: '1.5px solid ' + C.infoBorder, display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <Upload size={14} />
            Загрузить скан
            <input
              type="file"
              accept="image/*,application/pdf"
              style={{ display: 'none' }}
              disabled={consentSaving}
              onChange={async (e) => {
                if (!e.target.files?.[0] || consentSaving) return;
                const input = e.target;
                setConsentSaving(true);
                setConsentError('');
                try {
                  const url = await uploadPhoto(input.files[0], { context: 'pd-consents', projectScoped: false });
                  if (!url) throw new Error('Не удалось загрузить скан. Повторите загрузку.');
                  const response = await fetch(API + '/pd-consents', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      userId: user.id,
                      signedAt: new Date().toLocaleString('ru-RU'),
                      scanUrl: url,
                      uploadedBy: user.name,
                      consentVariant: consentVariantOf(consentSubject),
                    }),
                  });
                  if (!response.ok) {
                    const body = await response.json().catch(() => ({}));
                    throw new Error(body.detail?.message || (typeof body.detail === 'string' ? body.detail : 'Не удалось сохранить согласие'));
                  }
                  await refreshData();
                } catch (error) {
                  setConsentError(error.message || 'Не удалось сохранить согласие');
                } finally {
                  setConsentSaving(false);
                  input.value = '';
                }
              }}
            />
          </label>
        )}
      </div>

      <div style={{ ...card, padding: '20px', marginBottom: '15px' }}>
        <h4 style={{ color: C.text, marginBottom: '10px', fontSize: '14px', fontWeight: '600' }}>📄 Мой договор</h4>
        {normalizedContract ? (
          <div>
            <p style={{ color: C.textSec, fontSize: '13px' }}>{'Договор № ' + normalizedContract.contractNumber + ' · ' + normalizedContract.contractType + ' · ' + normalizedContract.project}</p>
            {(() => {
              const missing = performerMissingRequisites({
                ...(contractProfile || {}),
                fullName: contractProfile?.fullName || user.name,
              }, normalizedContract.contractType);
              if (!missing.length) return null;
              return <p style={{ color: C.danger || '#b42318', fontSize: '13px' }}>{'Для договора не хватает: ' + missing.join(', ') + '.'}</p>;
            })()}
            <button
              onClick={() => {
                const open = (full) => showPreview(buildContractContent(full, normalizedContract, myContractItems), 'Договор');
                if (!profileNeedsReveal(contractProfile)) {
                  open(contractProfile);
                  return;
                }
                profileForDocument(API, contractProfile, 'contract').then(open).catch((error) => {
                  alert(error.message || 'Не удалось подготовить договор');
                });
              }}
              style={{ ...btnB, marginTop: '8px' }}
            >
              <Eye size={14} />
              Просмотр
            </button>
          </div>
        ) : (
          <p style={{ color: C.textMuted, fontSize: '13px' }}>Договор не найден</p>
        )}
      </div>

      <div style={{ ...card, padding: '20px' }}>
        <h4 style={{ color: C.text, marginBottom: '10px', fontSize: '14px', fontWeight: '600' }}>📋 Мои акты</h4>
        {myActs.map((act) => {
          const totalAmt = act.totalAmount || 0;
          const paidAmt = act.paidAmount || 0;
          const toolDed = actToolDeduction(act);
          const rest = actRemaining(act);
          return (
            <div key={act.id} style={{ padding: '12px', backgroundColor: C.bg, borderRadius: '8px', marginBottom: '8px', border: '1.5px solid ' + C.border }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <b style={{ fontSize: '13px', color: C.text }}>{(isDailyReport(act) ? 'Дневной отчёт №' : 'Акт №') + act.id}</b>
                  <p style={{ color: C.textSec, margin: '2px 0', fontSize: '12px' }}>{[act.project, actPeriod(act)].filter(Boolean).join(' · ')}</p>
                  {isDailyReport(act) ? <p>Для проверки объёма. Оплата по итоговому акту.</p> : <>
                  <p style={{ color: C.text, margin: '1px 0', fontSize: '12px' }}>{((isDraftAct(act) || isReviewedAct(act)) ? 'План: ' : 'Начислено: ') + formatRub((isDraftAct(act) || isReviewedAct(act)) ? (actPlanAmount(act) || totalAmt) : totalAmt)}</p>
                  {toolDed > 0 && <p style={{ color: C.danger, margin: '1px 0', fontSize: '12px' }}>{'Удержания: -' + formatRub(toolDed)}</p>}
                  {!(isDraftAct(act) || isReviewedAct(act)) && <p style={{ color: C.success, margin: '1px 0', fontSize: '12px' }}>{'Оплачено: ' + formatRub(paidAmt)}</p>}
                  {actAdvance(act)>0 && <p>Зачтён аванс: {formatRub(actAdvance(act))}</p>}
                  {actRetention(act)>0 && <p> · Гарантийное удержание: {formatRub(actRetention(act))}</p>}
                  {rest > 0 && <p style={{ color: C.danger, margin: '1px 0', fontSize: '12px', fontWeight: '600' }}>{'Остаток: ' + formatRub(rest)}</p>}
                  </>}
                </div>
                <button aria-label="Просмотреть документ" title="Просмотреть документ" onClick={() => showPreview(buildActContent(act), actLabel(act))} style={{ ...btnB, minHeight: 44, minWidth: 44, flexShrink: 0 }}>
                  <Eye size={14} />
                </button>
              </div>
            </div>
          );
        })}
        {myActs.length === 0 && <p style={{ color: C.textMuted, fontSize: '13px' }}>Актов нет</p>}
      </div>

      <div style={{ ...card, padding: '20px', marginTop: '15px' }}>
        <h4 style={{ color: C.text, marginBottom: '10px', fontSize: '14px', fontWeight: '600' }}>🔒 АОСР на подпись</h4>
        {myHiddenActs.map((act) => (
          <div key={act.id} style={{ padding: '12px', backgroundColor: C.bg, borderRadius: '8px', marginBottom: '8px', border: '1.5px solid ' + C.border }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0, flex: '1 1 190px', overflowWrap: 'anywhere' }}>
                <b style={{ fontSize: '13px', color: C.text }}>{act.actNumber || 'АОСР'} · {act.workName || 'Работа'}</b>
                <p style={{ color: C.textSec, margin: '3px 0', fontSize: '12px' }}>
                  {(act.projectName || '—') + ' · ' + (act.quantity || 0) + ' ' + (act.unit || '') + ' · ' + (formatRuDate(act.workDate) || 'без даты')}
                </p>
                <span style={{
                  display: 'inline-flex',
                  padding: '2px 8px',
                  borderRadius: '10px',
                  fontSize: '11px',
                  fontWeight: 700,
                  backgroundColor: act.signedSubcontractor ? C.successLight : C.warningLight,
                  color: act.signedSubcontractor ? C.success : C.warning,
                }}>
                  {act.signedSubcontractor ? 'Подписано исполнителем' : 'Нужна подпись исполнителя'}
                </span>
              </div>
              <div style={{alignItems:'center', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button onClick={() => setEditingHiddenAct(act)} style={{ ...btnB, padding: '6px 10px', fontSize: '12px' }}>
                  <CheckCircle size={13} />
                  Подписать
                </button>
                <button onClick={() => showPreview(profile => buildHiddenActContent(act, profile), 'АОСР № ' + (act.actNumber || act.id), act)} style={{ ...btnO, padding: '6px 10px', fontSize: '12px' }}>
                  <Printer size={13} />
                  Печать
                </button>
              </div>
            </div>
          </div>
        ))}
        {myHiddenActs.length === 0 && <p style={{ color: C.textMuted, fontSize: '13px' }}>АОСР на подпись нет</p>}
      </div>

      <ProjectHiddenWorksActSignatureModal
        act={editingHiddenAct}
        mode="executor"
        setEditingAct={setEditingHiddenAct}
        setHiddenActs={setHiddenActs}
        C={C}
        card={card}
        inp={inp}
        btnG={btnG}
        btnO={btnO}
      />
    </div>
  );
}
