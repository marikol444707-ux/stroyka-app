import React from 'react';

const ESTIMATES_TABS = [
  ['list', '📋 Сметы'],
  ['import', '📥 Импорт Гранд Смета'],
  ['norms', '⚙️ Нормы материалов'],
];

export default function EstimatesTabsNav({canCreate, estimatesTab, setEstimatesTab, setActivePage, btnO, btnG}) {
  return (
    <div className="section-actions" style={{display:'flex',gap:'8px',marginBottom:'20px',flexWrap:'wrap'}}>
      {ESTIMATES_TABS.filter(([tab]) => canCreate || tab === 'list').map(([tab, label]) => (
        <button
          key={tab} aria-pressed={estimatesTab === tab}
          onClick={() => setEstimatesTab(tab)}
          style={{...(estimatesTab===tab?btnO:btnG),fontSize:'12px',padding:'7px 14px'}}
        >
          {label}
        </button>
      ))}
      {canCreate && <button onClick={() => setActivePage('pricelists')} style={{...btnG,fontSize:'12px',padding:'7px 14px'}}>
        🏷️ Прайс-листы
      </button>}
    </div>
  );
}
