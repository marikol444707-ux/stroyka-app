import React from 'react';
import { ArrowRightLeft, PackageCheck, Search } from 'lucide-react';

const ACTIONS = [
  ['main', 'Проверить наличие', 'Основной склад', Search],
  ['invoices', 'Принять', 'Накладные', PackageCheck],
  ['move', 'Передать', 'Перемещение', ArrowRightLeft],
];

const SECTIONS = [
  ['control', 'Контроль'],
  ['objects', 'Объекты'],
  ['history', 'История'],
  ['tools', 'Инструменты'],
  ['inventory', 'Инвентаризация'],
  ['warehouses', 'Склады'],
];

export default function WarehouseTabsNav({showDirectory, warehouseTab, setWarehouseTab, setShowForm, btnO, btnG, isMobile}) {
  const touchCompact = typeof window !== 'undefined'
    && (window.visualViewport?.width || window.innerWidth || 0) < 1100
    && (
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
      || (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || ''))
    );
  const compact = isMobile || touchCompact;
  const select = tab => {
    setWarehouseTab(tab);
    setShowForm(false);
  };
  const buttonStyle = tab => ({
    ...(warehouseTab === tab ? btnO : btnG),
    justifyContent:'center', minHeight:44, minWidth:0, whiteSpace:'normal',
    lineHeight:1.25, padding:'8px', fontSize:13, overflowWrap:'anywhere',
  });

  return (
    <nav aria-label="Склад" style={{margin:'0 auto 20px', width:'100%', maxWidth:compact ? 720 : '100%'}}>
      <div role="group" aria-label="Основные действия склада" style={{
        display:'grid', gap:8, marginBottom:10,
        gridTemplateColumns:'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
      }}>
        {ACTIONS.map(([tab, action, section, Icon]) => (
          <button key={tab} type="button" aria-pressed={warehouseTab === tab} onClick={() => select(tab)}
            style={{...buttonStyle(tab), display:'flex', alignItems:'center', gap:8}}>
            <Icon size={18} aria-hidden="true" style={{flexShrink:0}}/>
            <span style={{textAlign:'left'}}>
              <strong style={{display:'block', fontSize:14}}>{action}</strong>
              <span style={{display:'block', fontSize:12, fontWeight:400}}>{section}</span>
            </span>
          </button>
        ))}
      </div>
      <div role="group" aria-label="Другие разделы склада" style={{
        display:compact ? 'grid' : 'flex', gridTemplateColumns:'repeat(2, minmax(0, 1fr))',
        flexWrap:'wrap', gap:8,
      }}>
        {SECTIONS.filter(([tab]) => tab !== 'warehouses' || showDirectory).map(([tab, label]) => (
          <button key={tab} type="button" aria-pressed={warehouseTab === tab} onClick={() => select(tab)}
            style={buttonStyle(tab)}>{label}</button>
        ))}
      </div>
    </nav>
  );
}
