import React from 'react';
import { Plus } from 'lucide-react';

function SupplyHeaderTabs({
  C,
  btnO,
  btnG,
  role,
  isLeadership,
  canCreate,
  curTab,
  tabs,
  showSupplyForm,
  setShowSupplyForm,
  setSupplyTab,
  setShowForm,
}) {
  const subtitle =
    ['мастер','субподрядчик','бригадир'].includes(role)
      ? 'Создавайте заявки на материалы для объекта'
      : role === 'прораб'
        ? 'Подтверждайте заявки мастеров и создавайте свои'
        : isLeadership
          ? 'Утверждайте заявки и проверяйте остатки на складе'
          : 'Утверждённые заявки на закупку';

  const showCreateButton = canCreate && typeof setShowSupplyForm === 'function' && curTab !== 'catalog' && curTab !== 'invoices' && curTab !== 'suppliers' && curTab !== 'deliveries';

  const selectTab = (tabId) => {
    setSupplyTab(tabId);
    setShowSupplyForm(false);
    if (tabId !== 'suppliers') setShowForm(false);
  };

  return (
    <>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'20px',flexWrap:'wrap',gap:'10px'}}>
        <div>
          <b style={{color:C.text,fontSize:'18px',display:'block'}}>🛒 Снабжение — Заявки на материалы</b>
          <p style={{color:C.textSec,fontSize:'12px',margin:'2px 0 0'}}>{subtitle}</p>
        </div>
        {showCreateButton && (
          <button aria-expanded={Boolean(showSupplyForm)} onClick={()=>setShowSupplyForm(!showSupplyForm)} style={btnO}>
            {showSupplyForm ? 'Скрыть форму' : <><Plus size={16}/>Новая заявка</>}
          </button>
        )}
      </div>

      <div className="section-actions" style={{display:'flex',gap:'8px',marginBottom:'16px',flexWrap:'wrap'}}>
        {tabs.map(t=>(
          <button
            key={t.id} aria-pressed={curTab === t.id}
            onClick={()=>selectTab(t.id)}
            style={{...(curTab===t.id?btnO:btnG),fontSize:'12px',padding:'7px 14px'}}
          >
            {t.label}
          </button>
        ))}
      </div>
    </>
  );
}

export default SupplyHeaderTabs;
