import React from 'react';
import { ruCount } from '../utils/ruPlural';

export default function ProjectMaterialsStockPanel({
  projectName,
  materials = [],
  warehouseMain = [],
  isMobile = false,
  C,
  card,
}) {
  const [search, setSearch] = React.useState('');
  const [workPackage, setWorkPackage] = React.useState('');
  const [positiveOnly, setPositiveOnly] = React.useState(true);
  const loadStep = isMobile ? 48 : 120;
  const [page, setPage] = React.useState(null);
  const firstNewCard = React.useRef(null);

  const objectMaterials = React.useMemo(
    () => materials.filter(m => m.project === projectName),
    [materials, projectName]
  );

  const workPackageOptions = React.useMemo(
    () => [...new Set(objectMaterials.map(m => String(m.workPackage || m.work_package || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru')),
    [objectMaterials]
  );

  const filteredMaterials = React.useMemo(() => {
    const q = search.trim().toLowerCase();

    return objectMaterials.filter(m => {
      const pkg = String(m.workPackage || m.work_package || '').trim();
      const qty = Number(m.quantity || 0);
      const haystack = [
        m.name,
        m.category,
        pkg
      ].join(' ').toLowerCase();

      if (positiveOnly && qty <= 0) return false;
      if (workPackage && pkg !== workPackage) return false;
      if (q && !haystack.includes(q)) return false;

      return true;
    });
  }, [objectMaterials, positiveOnly, search, workPackage]);

  React.useEffect(() => {
    setPage(null);
  }, [loadStep, projectName, positiveOnly, search, workPackage]);

  // Only an explicit request for another batch moves focus.
  React.useLayoutEffect(() => {
    const row = firstNewCard.current;
    if (!row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: 'start' });
  }, [page]);

  const shownMaterials = filteredMaterials.slice(0, page?.limit ?? loadStep);
  const hiddenMaterials = Math.max(0, filteredMaterials.length - shownMaterials.length);

  const mainStockMap = {};

  warehouseMain.forEach(m => {
    mainStockMap[m.name] = Number(m.quantity || 0);
  });

  if (objectMaterials.length === 0) {
    return (
      <div style={{
        ...card,
        padding: '18px',
        marginBottom: '14px',
        backgroundColor: C.bg,
        textAlign: 'center',
        color: C.textMuted,
        fontSize: '13px'
      }}>
        📦 Материалов на объекте нет. Создайте заявку снабжения или переместите материал с основного склада на объект.
      </div>
    );
  }

  return (
    <div style={{
      ...card,
      padding: '14px',
      marginBottom: '14px',
      backgroundColor: C.bg
    }}>
      <div style={{display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '10px'}}>
        <b style={{color: C.text, fontSize: '13px'}}>
          📦 Остатки на объекте ({filteredMaterials.length} из {objectMaterials.length} поз.)
        </b>
        <button
          type="button"
          onClick={() => setPositiveOnly(v => !v)}
          style={{
            padding: '6px 10px',
            borderRadius: '8px',
            border: '1.5px solid ' + (positiveOnly ? C.accentBorder : C.border),
            backgroundColor: positiveOnly ? C.accentLight : C.bgWhite,
            color: positiveOnly ? C.accent : C.textSec,
            cursor: 'pointer',
            fontSize: '11px',
            fontWeight: '600'
          }}
          title="Переключить отображение нулевых и отрицательных остатков"
        >
          {positiveOnly ? 'Только положительные' : 'Все остатки'}
        </button>
      </div>

      <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(180px, 100%), 1fr))', gap: '8px', marginBottom: '10px'}}>
        <input
          aria-label="Поиск по остаткам на объекте"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Поиск: название, категория, пакет"
          style={{
            padding: '8px 10px',
            borderRadius: '8px',
            border: '1.5px solid ' + C.border,
            backgroundColor: C.bgWhite,
            color: C.text,
            fontSize: '12px',
            minWidth: 0
          }}
        />
        <select
          aria-label="Пакет работ"
          value={workPackage}
          onChange={e => setWorkPackage(e.target.value)}
          style={{
            padding: '8px 10px',
            borderRadius: '8px',
            border: '1.5px solid ' + C.border,
            backgroundColor: C.bgWhite,
            color: workPackage ? C.text : C.textSec,
            fontSize: '12px',
            minWidth: 0
          }}
        >
          <option value="">Все пакеты работ</option>
          {workPackageOptions.map(pkg => <option key={pkg} value={pkg}>{pkg}</option>)}
        </select>
      </div>

      {filteredMaterials.length === 0 ? (
        <div style={{
          padding: '18px',
          borderRadius: '8px',
          backgroundColor: C.bgWhite,
          border: '1.5px dashed ' + C.border,
          color: C.textMuted,
          fontSize: '12px',
          textAlign: 'center'
        }}>
          Ничего не найдено. Измените поиск, пакет работ или режим отображения остатков.
        </div>
      ) : (
        <>
        <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(min(220px, 100%), 1fr))', gap: '8px'}}>
          {shownMaterials.map((m, index) => {
            const onMain = mainStockMap[m.name] || 0;
            const qty = Number(m.quantity || 0);
            const low = Boolean(m.minQuantity) && qty < Number(m.minQuantity);
            const empty = qty <= 0;

            return (
              <div key={m.id} {...(index === page?.firstNew ? { ref: firstNewCard, tabIndex: -1 } : {})} style={{
                minWidth: 0,
                overflowWrap: 'anywhere',
                padding: '10px',
                borderRadius: '8px',
                backgroundColor: C.bgWhite,
                border: '1.5px solid ' + (low ? C.dangerBorder : C.border),
                opacity: empty ? 0.72 : 1
              }}>
                <b style={{color: C.text, fontSize: '12px', display: 'block'}}>{m.name}</b>
                {m.category && (
                  <span style={{fontSize: '10px', color: C.textMuted, display: 'block', marginTop: '2px'}}>
                    {m.category}
                  </span>
                )}
                {(m.workPackage || m.work_package) && (
                  <span style={{fontSize: '10px', color: C.textSec, display: 'block', marginTop: '2px'}}>
                    📁 {m.workPackage || m.work_package}
                  </span>
                )}
                <div style={{display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px 8px', marginTop: '4px'}}>
                  <span style={{
                    fontSize: '11px',
                    color: empty ? C.textMuted : low ? C.danger : C.success,
                    fontWeight: '600'
                  }}>
                    {'На объекте: ' + qty.toLocaleString('ru-RU') + ' ' + (m.unit || 'шт')}
                  </span>
                  {onMain > 0 && (
                    <span style={{fontSize: '11px', color: C.info}} title="Есть на основном складе">
                      {'+ склад: ' + onMain.toLocaleString('ru-RU')}
                    </span>
                  )}
                </div>
                {low && (
                  <span style={{fontSize: '10px', color: C.danger, fontWeight: '600', marginTop: '3px', display: 'block'}}>
                    ⚠️ Ниже минимума {m.minQuantity}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {hiddenMaterials > 0 && (
          <button
            type="button"
            onClick={() => setPage({
              firstNew: shownMaterials.length,
              limit: Math.min(filteredMaterials.length, shownMaterials.length + loadStep),
            })}
            style={{
              width: '100%',
              justifyContent: 'center',
              minHeight: '44px',
              marginTop: '10px',
              padding: '9px 12px',
              borderRadius: '10px',
              border: '1.5px solid ' + C.border,
              backgroundColor: C.bgWhite,
              color: C.textSec,
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: '700'
            }}
          >
            Показать ещё {ruCount(Math.min(hiddenMaterials, loadStep), 'материал', 'материала', 'материалов')}
          </button>
        )}
        <p role="status" style={{color: C.textMuted, fontSize: '11px', margin: '8px 0 0'}}>
          Показано {shownMaterials.length} из {filteredMaterials.length}.
        </p>
        </>
      )}
    </div>
  );
}
