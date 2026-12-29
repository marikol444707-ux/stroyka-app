import React from 'react';
import { Plus } from 'lucide-react';

// Use the page's existing allowed tabs as the only source of navigation.
// Grouping is presentation-only: notifications and saved destinations keep
// addressing inbox/all/approved/mine, suppliers/catalog, deliveries, invoices.
const SECTIONS = [
  { id: 'requests', label: 'Заявки', tabs: ['inbox', 'approved', 'all', 'mine'] },
  { id: 'partners', label: 'Поставщики', tabs: ['suppliers', 'catalog'] },
  { id: 'delivery', label: 'Поставки', tabs: ['deliveries'] },
  { id: 'billing', label: 'Счета', tabs: ['invoices'] },
];

function supplySections(tabs) {
  const sections = SECTIONS.map(section => {
    const children = tabs.filter(tab => section.tabs.includes(tab.id));
    const only = children.length === 1 ? children[0] : null;
    // Do not label a catalogue-only or a personal-only view as a wider registry.
    const label = only && ['catalog', 'mine'].includes(only.id) ? only.label : section.label;
    return { id: section.id, label, children };
  }).filter(section => section.children.length > 0);
  const grouped = new Set(sections.flatMap(section => section.children.map(tab => tab.id)));
  // Preserve a destination if the parent page adds an ungrouped tab in future.
  return [...sections, ...tabs.filter(tab => !grouped.has(tab.id)).map(tab =>
    ({ id: 'legacy:' + tab.id, label: tab.label, children: [tab] }))];
}

function SupplyHeaderTabs({
  C,
  btnO,
  btnG,
  role,
  canCreate,
  curTab,
  tabs,
  showSupplyForm,
  setShowSupplyForm,
  setSupplyTab,
  setShowForm,
}) {
  const subtitle = {
    mine: 'Ваши заявки на материалы',
    all: 'Заявки на всех этапах',
    approved: tabs?.some(tab => tab.id === 'all')
      ? 'Только утверждённые заявки. Для других статусов выберите «Все».'
      : 'Только утверждённые заявки',
    inbox: role === 'прораб' ? 'Новые заявки на подтверждение' : 'Новые заявки и заявки, подтверждённые прорабом',
  }[curTab];

  const showCreateButton = canCreate && typeof setShowSupplyForm === 'function' && curTab !== 'catalog' && curTab !== 'invoices' && curTab !== 'suppliers' && curTab !== 'deliveries';

  const sections = supplySections(tabs || []);
  const activeSection = sections.find(section => section.children.some(tab => tab.id === curTab));

  const selectTab = (tabId) => {
    if (tabId === curTab) return;
    setSupplyTab(tabId);
    setShowSupplyForm(false);
    if (tabId !== 'suppliers') setShowForm(false);
  };

  return (
    <>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'20px',flexWrap:'wrap',gap:'10px'}}>
        <div>
          <b style={{color:C.text,fontSize:'18px',display:'block'}}>Снабжение</b>
          {activeSection?.id === 'requests' && <p style={{color:C.textSec,fontSize:'14px',margin:'4px 0 0'}}>{subtitle}</p>}
        </div>
        {showCreateButton && (
          <button type="button" aria-expanded={Boolean(showSupplyForm)} onClick={()=>setShowSupplyForm(!showSupplyForm)} style={{...btnO,minHeight:44}}>
            {showSupplyForm ? 'Скрыть форму' : <><Plus size={16}/>Новая заявка</>}
          </button>
        )}
      </div>

      <nav aria-label="Разделы снабжения" className="section-actions" style={{display:'flex',gap:'8px',marginBottom:'12px',flexWrap:'wrap'}}>
        {sections.map(section => {
          const active = section.id === activeSection?.id;
          // Opening a section uses the same role-specific first destination
          // as before. Re-clicking the current section leaves its form intact.
          return <button
            type="button" key={section.id} aria-pressed={active}
            onClick={() => { if (!active) selectTab(section.children[0].id); }}
            style={{...(active?btnO:btnG),fontSize:'13px',minHeight:44,padding:'8px 14px'}}
          >{section.label}</button>;
        })}
      </nav>
      {activeSection?.children.length > 1 && (
        <div role="group" aria-label={activeSection.id === 'requests' ? 'Очереди заявок' : 'Реестр и каталоги'}
          className="section-actions" style={{display:'flex',gap:'7px',marginBottom:'16px',flexWrap:'wrap'}}>
          {activeSection.children.map(tab => (
            <button
              type="button" key={tab.id} aria-pressed={curTab === tab.id}
              onClick={() => selectTab(tab.id)}
              style={{...(curTab===tab.id?btnO:btnG),fontSize:'13px',minHeight:44,padding:'7px 12px'}}
            >{tab.id === 'suppliers' ? 'Реестр поставщиков' : tab.label}</button>
          ))}
        </div>
      )}
    </>
  );
}

export default SupplyHeaderTabs;
