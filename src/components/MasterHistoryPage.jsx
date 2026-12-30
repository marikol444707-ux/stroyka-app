import React from 'react';
import { executorAmounts, workStatus, workSummary } from '../features/master-cabinet/recentExecutorWorks';
import useProtectedFileObjectUrl from '../features/uploads/useProtectedFileObjectUrl';
import { usesWorkAcceptance } from '../features/work-acceptance/acceptance';
import { ChevronDown, ChevronUp, Search } from 'lucide-react';
import { ruCount } from '../utils/ruPlural';
import { formatRub } from '../utils/formatMoney';
import { formatRuDate } from '../utils/ruDate';

export default function MasterHistoryPage({
  C,
  btnG,
  card,
  expandedProject,
  fileSrc,
  fmtMeasure,
  listSearch,
  matchSearch,
  myJournal,
  piecework,
  setExpandedProject,
  setListSearch,
  setShowPhotoModal,
  user,
  onOpenMaterials,
  onOpenAcceptance,
}) {
  const success = `var(--ex-green, ${C.success})`;
  const danger = `var(--ex-danger, ${C.danger})`;
  const warning = `var(--ex-warning, ${C.warning})`;
  const statusInk = status => status === 'Подтверждено' ? success : status === 'Отклонено' ? danger : warning;
  const acceptedTotal = workSummary(myJournal || []).find(group => group.status === 'Подтверждено')?.total ?? 0;

  return (
    <div>
      <h3 style={{ color: C.text, marginBottom: '14px', fontSize: '18px', fontWeight: '700' }}>📅 История работ по дням</h3>
      <div className="grid-2-mobile-1" style={{ background: 'linear-gradient(135deg,#064e43,#006b51)', padding: '16px 20px', borderRadius: '12px', marginBottom: '14px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
        <div>
          <p style={{ color: 'rgba(255,255,255,0.85)', fontSize: '11px', margin: 0 }}>Принято всего</p>
          <b style={{ color: 'white', fontSize: '18px' }}>{formatRub(acceptedTotal)}</b>
        </div>
        <div style={{ textAlign: 'right' }}>
          <p style={{ color: 'rgba(255,255,255,0.85)', fontSize: '11px', margin: 0 }}>Сдельные начисления</p>
          <b style={{ color: 'white', fontSize: '18px' }}>
            {formatRub((piecework || []).filter((pw) => Number(pw.staffId) === user.id).reduce((sum, pw) => sum + Number(pw.total || 0), 0))}
          </b>
        </div>
      </div>

      {(myJournal || []).some(work => work.settlementVersion === 2) && <p style={{color: C.textSec}}>Оплата по договорам и штрафы показаны в актах ниже.</p>}

      <div style={{ position: 'relative', marginBottom: '14px' }}>
        <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: C.textMuted }} />
        <input placeholder="🔍 Поиск работы или объекта" value={listSearch} onChange={(e) => setListSearch(e.target.value)} style={{ ...C.inp, marginBottom: 0, paddingLeft: '32px' }} />
      </div>

      {(() => {
        const filtered = myJournal.filter((work) => matchSearch(listSearch, work.description, work.project));
        if (filtered.length === 0) {
          return (
            <div style={{ ...card, padding: '40px', textAlign: 'center', color: C.textMuted }}>
              {myJournal.length === 0
                ? 'Истории работ пока нет. Введите работу на странице «Работы» — после подтверждения прорабом она появится здесь.'
                : 'По запросу ничего не найдено'}
            </div>
          );
        }

        const byDate = {};
        filtered.forEach((work) => {
          const date = String(work.date || work.confirmedAt || '').split('T')[0] || 'Без даты';
          if (!byDate[date]) byDate[date] = { works: [] };
          byDate[date].works.push(work);
        });

        const dates = Object.keys(byDate).sort((a, b) => b.localeCompare(a));
        const paidWorkJournalIds = new Set(
          (piecework || [])
            .filter((pw) => Number(pw.staffId) === user.id && pw.workJournalId)
            .map((pw) => Number(pw.workJournalId))
        );

        return dates.map((date) => {
          const group = byDate[date];
          const isOpen = expandedProject === date;
          const byProject = {};
          group.works.forEach((work) => {
            const projectName = work.project || 'Без объекта';
            if (!byProject[projectName]) byProject[projectName] = [];
            byProject[projectName].push(work);
          });
          const projectNames = Object.keys(byProject).sort();

          return (
            <div key={date} style={{ ...card, marginBottom: '10px' }}>
              <button
                type="button"
                aria-expanded={isOpen}
                style={{
                  display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center', width: '100%',
                  boxSizing: 'border-box', padding: '14px 16px', border: 0, background: 'transparent',
                  textAlign: 'left', font: 'inherit', cursor: 'pointer',
                }}
                onClick={() => setExpandedProject(isOpen ? null : date)}
              >
                <span style={{ flex: '1 1 110px' }}>
                  <b style={{ color: C.text, fontSize: '14px', whiteSpace: 'nowrap' }}>📅 {formatRuDate(date)}</b>
                  <span style={{ display: 'block', color: C.textSec, marginTop: '3px', fontSize: '12px' }}>
                    {ruCount(group.works.length, 'работа', 'работы', 'работ')} · {ruCount(projectNames.length, 'объект', 'объекта', 'объектов')}
                  </span>
                </span>
                <span style={{ flex: '1 1 180px', minWidth: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ flex: 1, minWidth: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>
                    {workSummary(group.works).map(({status, count, total, unpriced}) => (
                      <span key={status} style={{display: 'block', color: statusInk(status), fontSize: '13px'}}>
                        {status === 'Подтверждено' ? 'Принято' : status==='Отклонено' ? 'Отклонено, не входит в заработок' : status} ({count}) · {unpriced === count ? 'цена не назначена' : formatRub(total)}
                        {unpriced > 0 && unpriced < count && ' · без цены ' + unpriced}
                      </span>
                    ))}
                  </span>
                  {isOpen ? <ChevronUp size={16} color={C.textMuted} /> : <ChevronDown size={16} color={C.textMuted} />}
                </span>
              </button>

              {isOpen && (
                <div style={{ borderTop: '1.5px solid ' + C.border }}>
                  {projectNames.map((projectName) => (
                    <div key={projectName} style={{ padding: '10px 16px', borderBottom: '1px solid ' + C.border }}>
                      <b style={{ color: success, fontSize: '12px', display: 'block', marginBottom: '6px' }}>🏗 {projectName}</b>
                      {byProject[projectName].map((work) => {
                        const status = workStatus(work);
                        const statusColor = statusInk(status);
                        const statusBackground = status === 'Подтверждено' ? C.successLight : status === 'Отклонено' ? C.dangerLight : C.warningLight;
                        const statusIcon = status === 'Подтверждено' ? '✅' : status === 'Отклонено' ? '❌' : '⏳';
                        const isPaid = paidWorkJournalIds.has(Number(work.id));
                        const {total: amount, price} = executorAmounts(work);

                        return (
                          <div key={work.id} style={{ padding: '8px 0', borderBottom: '1px solid ' + C.border, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <b style={{ fontSize: '13px', color: C.text, display: 'block' }}>{work.description}</b>
                              <p style={{ color: C.textSec, margin: '2px 0', fontSize: '11px' }}>{fmtMeasure(work.quantity, work.unit)}</p>
                              {usesWorkAcceptance(work) && onOpenAcceptance && <button onClick={() => onOpenAcceptance(work)} style={{...btnG, margin: '6px'}}>{status === 'На доработке' ? 'Исправить и сдать' : 'Приёмка и замечания'}</button>}
                              {work.materialAccountingVersion === 2 && status !== 'На доработке' && onOpenMaterials && <button onClick={() => onOpenMaterials(work)} style={{...btnG, margin: '6px 0'}}>Материалы и брак</button>}
                              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '3px' }}>
                                <span style={{ padding: '2px 8px', borderRadius: '8px', fontSize: '10px', fontWeight: '600', backgroundColor: statusBackground, color: statusColor }}>
                                  {statusIcon + ' ' + status}
                                </span>
                                {status === 'Подтверждено' && (work.settlementVersion === 2 ? <span>Расчёт по акту договора</span> : (
                                  isPaid ? (
                                    <span style={{ padding: '2px 8px', borderRadius: '8px', fontSize: '10px', fontWeight: '600', backgroundColor: C.successLight, color: success }}>
                                      💰 Зачислено в зарплату
                                    </span>
                                  ) : (
                                    <span style={{ padding: '2px 8px', borderRadius: '8px', fontSize: '10px', fontWeight: '600', backgroundColor: C.warningLight, color: warning }}>
                                      ⏳ Ждёт зарплаты
                                    </span>
                                  )
                                ))}
                              </div>
                              {work.comment && status === 'Отклонено' && <p style={{ color: danger, fontSize: '10px', margin: '4px 0 0' }}>Причина: {work.comment}</p>}
                            </div>
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              <b style={{ color: statusInk(status), fontSize: '13px' }}>
                                {price != null && <small style={{display: 'block'}}>{formatRub(price)}/{work.unit}</small>}
                                {amount == null ? 'цена не назначена' : formatRub(amount)}
                              </b>
                              {String(work.photoUrl || '').split(',').map(url => url.trim()).filter(Boolean).map((url, index) => (
                                <HistoryPhoto key={url + index} {...{url, fileSrc, setShowPhotoModal, btnG}} index={index}/>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        });
      })()}
    </div>
  );
}


function HistoryPhoto({url, fileSrc, setShowPhotoModal, btnG, index}) {
  const {src, loading, error} = useProtectedFileObjectUrl(url, fileSrc);
  return <button aria-label={'Фото работы ' + (index + 1)} disabled={loading || !src || Boolean(error)}
    title={error || 'Открыть фото'} onClick={() => setShowPhotoModal(src)}
    style={{...btnG, padding:'2px 6px', fontSize:'10px', marginLeft:'4px', marginTop:'2px'}}>
    {error ? 'Фото недоступно' : loading ? 'Загрузка фото…' : '📷'}
  </button>;
}
