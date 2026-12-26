import { weatherRowsForProject } from '../weather/projectWeather';
import { selectRegulatoryRecords } from '../../utils/regulatoryRecordScope';
import React from 'react';

export default function ProjectJournalsHubTab({
  C,
  card,
  hiddenActs,
  prescriptionsList,
  project,
  projectJournalDiagnostics,
  setActiveProjectTab,
  tbJournal,
  weatherLog,
}) {
  const [expanded, setExpanded] = React.useState(false);
  // Keep material diagnostics off the journal's normal render path until requested.
  const diagnostics = expanded ? projectJournalDiagnostics(project) : null;
  const cards = diagnostics ? [
    { tab: 'АОСР', icon: '🔒', label: 'АОСР', hint: 'Печатные формы из сметы и журнала работ', count: hiddenActs.filter(act => act.projectName === project.name).length },
    {
      tab: 'Входной контроль',
      icon: '📦',
      label: 'Входной контроль материалов',
      issue: diagnostics.inspectionIssue,
      hint: 'Приёмка и проверка материалов · СП 48.13330.2019',
      count: diagnostics.inspections.length,
      warningCount: diagnostics.stockWithoutInspection.length,
      details: [
        { label: 'склад', value: diagnostics.projectStock.length, color: C.textSec },
        { label: 'контроль', value: diagnostics.inspections.filter(row => row.inspected).length, color: C.success },
        { label: 'ждут', value: diagnostics.inspections.filter(row => !row.inspected).length, color: diagnostics.inspections.some(row => !row.inspected) ? C.warning : C.textMuted },
        { label: 'не связано', value: diagnostics.stockWithoutInspection.length, color: diagnostics.stockWithoutInspection.length ? C.warning : C.textMuted },
      ],
    },
    {
      tab: 'Кабельная продукция',
      icon: '⚡',
      label: 'Кабельная продукция',
      issue: diagnostics.cableIssue,
      hint: 'Учёт кабеля и его испытаний · СП 76.13330 · ПУЭ',
      count: diagnostics.cables.length,
      warningCount: diagnostics.cableWithoutJournal.length,
      details: [
        { label: 'на складе', value: diagnostics.cableStock.length, color: C.textSec },
        { label: 'в журнале', value: diagnostics.cables.length, color: C.success },
        { label: 'не связано', value: diagnostics.cableWithoutJournal.length, color: diagnostics.cableWithoutJournal.length ? C.warning : C.textMuted },
      ],
    },
    {
      tab: 'Материалы',
      icon: '🔎',
      label: 'Сметная сверка',
      hint: 'По смете · сверх · вне сметы · алиасы',
      count: diagnostics.smetaRows.length,
      warningCount: diagnostics.smetaOutsideRows.length + diagnostics.aliasNeededRows.length,
      details: [
        { label: 'по смете', value: diagnostics.smetaInPlanRows.length, color: C.success },
        { label: 'сверх', value: diagnostics.smetaOverRows.length, color: diagnostics.smetaOverRows.length ? C.warning : C.textMuted },
        { label: 'вне/алиас', value: diagnostics.smetaOutsideRows.length + '/' + diagnostics.aliasNeededRows.length, color: diagnostics.smetaOutsideRows.length ? C.warning : C.textMuted },
      ],
    },
    { tab: 'Журнал ТБ', icon: '🛡️', label: 'Техника безопасности', hint: 'Инструктажи сотрудников · ГОСТ 12.0.004-2015', count: selectRegulatoryRecords(tbJournal, project).length },
    { tab: 'Погода', icon: '🌤', label: 'Погода', hint: 'Метеоусловия по дням', count: weatherRowsForProject(weatherLog,project).length },
    { tab: 'Предписания', icon: '⚠️', label: 'Предписания', hint: 'От технадзора и стройконтроля', count: (prescriptionsList || []).filter(item => Number(item.projectId) === Number(project.id) || String(item.projectName || '').trim() === String(project.name || '').trim()).length },
    { tab: 'Чат', icon: '💬', label: 'Чат проекта', hint: 'Переписка по объекту', count: null },
  ] : [];

  return (
    <details style={{marginBottom:'12px'}} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary style={{color:C.text, fontSize:'13px', fontWeight:700, padding:'12px 0', cursor:'pointer'}}>
        Связанные журналы
      </summary>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(220px,100%),1fr))', gap: '8px' }}>
        {cards.map(item => (
          <div
            key={item.tab}
            style={{ ...card, padding: '10px', minWidth: 0, border: '1.5px solid ' + (item.warningCount ? C.warningBorder : C.border), backgroundColor: item.warningCount ? C.warningLight : card.backgroundColor }}
          >
            <button type="button" onClick={() => setActiveProjectTab(item.tab)}
              style={{display:'flex', alignItems:'center', gap:'8px', minHeight:44, width:'100%', textAlign:'left',
                background:'transparent', border:0, padding:0, cursor:'pointer', color:C.text}}>
              <span aria-hidden="true" style={{ fontSize: '20px' }}>{item.icon}</span>
              <b style={{ color: C.text, fontSize: '13px' }}>{item.label}</b>
            </button>
            <p style={{ color: C.textSec, fontSize: '11px', margin: '0 0 6px' }}>{item.hint}</p>
            {item.issue ? <p role="status">{item.issue}</p> : item.count != null && <b style={{ color: item.warningCount ? C.warning : C.accent, fontSize: '13px' }}>{item.count + ' ' + (item.count === 1 ? 'запись' : item.count >= 2 && item.count <= 4 ? 'записи' : 'записей')}</b>}
            {!item.issue && item.details && (
              <div className="grid-3-mobile-1" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: '6px', marginTop: '10px' }}>
                {item.details.map(detail => (
                  <div key={detail.label} style={{ minWidth: 0 }}>
                    <p style={{ color: C.textMuted, fontSize: '10px', margin: '0 0 2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{detail.label}</p>
                    <b style={{ color: detail.color, fontSize: '12px' }}>{detail.value}</b>
                  </div>
                ))}
              </div>
            )}
            {!item.issue && item.warningCount > 0 && <p style={{ color: C.warning, fontSize: '11px', margin: '8px 0 0', fontWeight: '700' }}>Есть несвязанные позиции</p>}
          </div>
        ))}
      </div>
    </details>
  );
}
