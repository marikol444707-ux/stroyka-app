import React from 'react';
import { Edit2, Search, Trash2 } from 'lucide-react';
import { WORK_MATERIAL_NORM_RULES } from '../utils/materialNormUtils';
import { C, badge, btnB, btnG, btnR, btnState, card, inp } from '../constants/uiTheme';

export default function MaterialNormsListPanel({
  materialNormSearch,
  setMaterialNormSearch,
  materialNorms,
  materialNormsPage,
  loadMaterialNormsPage,
  materialNormRuleForCalc,
  materialTitleForNormRule,
  canEditMaterialNorms,
  editMaterialNorm,
  disableMaterialNorm,
  isMobile,
}) {
  const term = materialNormSearch.trim().toLowerCase();
  const loadedNorms = materialNorms || [];
  const filteredNorms = term
    ? loadedNorms.filter(n => [
      n.ruleKey,
      n.id,
      n.name,
      n.label,
      ...(Array.isArray(n.work) ? n.work : []),
      ...(Array.isArray(n.material) ? n.material : []),
      ...(Array.isArray(n.blockWork) ? n.blockWork : []),
    ].some(v => String(v || '').toLowerCase().includes(term)))
    : loadedNorms;
  const normsToShow = filteredNorms.length || term
    ? filteredNorms
    : WORK_MATERIAL_NORM_RULES.map(r => ({...r, ruleKey: r.id, name: materialTitleForNormRule(r), active: true}));
  const normQueryMatches = (materialNormsPage.search || '') === materialNormSearch.trim();
  const canLoadMoreNorms = normQueryMatches && materialNormsPage.hasMore;
  const canEdit = canEditMaterialNorms();

  return (
    <div className="material-norm-list" style={{display: 'grid', gridTemplateColumns:'minmax(0,1fr)', gap: '10px'}}>
      <div style={{...card, padding: '12px', display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(260px,1fr) auto', gap: '10px', alignItems: 'center'}}>
        <div style={{position: 'relative'}}>
          <Search size={14} style={{position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: C.textMuted}} />
          <input
            placeholder="Поиск нормы на сервере: работа, материал, код"
            value={materialNormSearch}
            onChange={e => setMaterialNormSearch(e.target.value)}
            style={{...inp, marginBottom: 0, paddingLeft: 34, width: '100%', boxSizing: 'border-box'}}
          />
          {(materialNormsPage.loading || materialNormsPage.error) && normQueryMatches && (
            <div style={{color: materialNormsPage.error ? C.danger : C.textMuted, fontSize: '11px', marginTop: '5px'}}>
              {materialNormsPage.error || 'Ищу нормы...'}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => loadMaterialNormsPage({search: materialNormSearch.trim(), offset: filteredNorms.length})}
          disabled={!canLoadMoreNorms || materialNormsPage.loading}
          style={btnState(btnB, !canLoadMoreNorms || materialNormsPage.loading, {justifyContent: 'center'})}
        >
          {materialNormsPage.loading ? 'Загружаю...' : canLoadMoreNorms ? 'Загрузить ещё нормы' : 'Нормы загружены'}
        </button>
        <p style={{gridColumn: isMobile ? 'auto' : '1 / -1', color: C.textMuted, fontSize: '11px', margin: 0}}>
          Показано {normsToShow.length} норм. Найденные нормы добавляются в список для расчёта.
        </p>
      </div>

      {normsToShow.map(n => {
        const rule = materialNormRuleForCalc(n);
        return (
          <div key={rule.id || rule.ruleKey} className="material-norm-row" style={{...card, overflowWrap:"anywhere", padding: '12px 14px', display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0,1.3fr) minmax(0,2fr) auto', gap: '12px', alignItems: 'center'}}>
            <div style={{minWidth: 0}}>
              <div style={{display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap'}}>
                <b style={{color: C.text, fontSize: '13px', display: 'block'}}>{rule.name || materialTitleForNormRule(rule)}</b>
                <span style={badge(C.success, C.successLight, C.successBorder)}>Глобальная</span>
              </div>
              <p style={{color: C.textMuted, margin: '3px 0 0', fontSize: '11px'}}>{rule.ruleKey || rule.id}</p>
            </div>
            <div style={{display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '8px', minWidth: 0}}>
              <div><span style={{color: C.textMuted, fontSize: '10px', textTransform: 'uppercase'}}>Работа</span><p style={{color: C.textSec, margin: '2px 0 0', fontSize: '12px'}}>{(rule.work || []).join(', ') || '—'}</p></div>
              <div><span style={{color: C.textMuted, fontSize: '10px', textTransform: 'uppercase'}}>Материал</span><p style={{color: C.textSec, margin: '2px 0 0', fontSize: '12px'}}>{(rule.material || []).join(', ') || '—'}</p></div>
              <div><span style={{color: C.textMuted, fontSize: '10px', textTransform: 'uppercase'}}>Норма</span><p style={{color: C.success, margin: '2px 0 0', fontSize: '12px', fontWeight: '700'}}>{Number(rule.qtyPerUnit || 0).toLocaleString('ru-RU') + ' ' + (rule.materialUnit || '') + ' / ' + (rule.workUnit || '')}</p></div>
              <div><span style={{color: C.textMuted, fontSize: '10px', textTransform: 'uppercase'}}>Слой</span><p style={{color: C.textSec, margin: '2px 0 0', fontSize: '12px'}}>{rule.thicknessBaseMm ? ('база ' + rule.thicknessBaseMm + ' мм' + (rule.defaultThicknessMm ? ' · типовой ' + rule.defaultThicknessMm + ' мм' : '')) : 'не учитывается'}</p></div>
            </div>
            <div style={{display: 'flex', gap: '6px', justifyContent: isMobile ? 'flex-start' : 'flex-end', flexWrap: 'wrap'}}>
              <button aria-label={n.id ? 'Редактировать' : 'Редактирование доступно только для сохранённой нормы'} disabled={!n.id || !canEdit} onClick={() => editMaterialNorm(n)} style={btnState(btnG, !n.id || !canEdit, {minWidth:44,minHeight:44,justifyContent:'center',padding: '6px'})} title={n.id ? 'Редактировать' : 'Редактирование доступно только для сохранённой нормы'}><Edit2 size={16} /></button>
              {canEdit && n.id && <button aria-label="Отключить норму" onClick={() => disableMaterialNorm(n.id)} style={{...btnR,minWidth:44,minHeight:44,justifyContent:'center',padding:'6px'}} title="Отключить норму"><Trash2 size={16} /></button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
