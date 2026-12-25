import React from 'react';

const SETTINGS_TABS = [
  ['requisites', 'Реквизиты компании'],
  ['documents', 'Юр. документы'],
];

export function settingsTabsFor({canManageSitePricing=false, canManageArchive=false, canExport=false, canReviewMax=false} = {}) {
  const tabs = [...SETTINGS_TABS];
  if (canManageArchive) tabs.push(['archive', canExport ? 'Архив и выгрузка' : 'Архив документов']);
  if (canReviewMax) tabs.push(['maxReview', 'Доставка MAX']);
  if (canManageSitePricing) tabs.push(['sitePricing', 'Прайс сайта']);
  return tabs;
}

export default function SettingsTabsNav({settingsTab, setSettingsTab, btnO, btnG, ...permissions}) {
  const tabs = settingsTabsFor(permissions);
  return (
    <nav aria-label="Настройки компании" style={{display:'flex',gap:'8px',marginBottom:'20px',flexWrap:'wrap'}}>
      {tabs.map(([tab, label])=>(
        <button type="button" key={tab} aria-pressed={settingsTab===tab} onClick={()=>setSettingsTab(tab)} style={{...(settingsTab===tab?btnO:btnG),fontSize:'12px',padding:'7px 14px',minHeight:44}}>
          {label}
        </button>
      ))}
    </nav>
  );
}
