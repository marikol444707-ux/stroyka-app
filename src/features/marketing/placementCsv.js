// Export only the published figures. Neither the raw order nor the ledger belongs in the file.
function cell(value){
  const text=String(value??'').replace(/[\r\n\t]/g,' ').trim();
  const safe=/^[=+@-]/.test(text)?"'"+text:text;
  return '"'+safe.replace(/"/g,'""')+'"';
}
const money=amount=>amount==null?'':(amount/100).toFixed(2).replace('.',',');

export function placementCsv({snapshot,starts,ends,stats,state,groups}){
  if(!stats)return '';
  const final=state.closed;
  const rows=[
    ['Учебный отчёт','Значение'],
    ['Номер',snapshot.number],
    ['Заголовок А',snapshot.title],
    ['Заголовок Б',snapshot.alternative],
    ['Аудитория',snapshot.audienceLabel],
    ['Начало',starts],['Окончание',ends],
    ['Статус',final?'На дату закрытия':'Предварительный'],
    ['Дата закрытия',final?.date],
    ['Открыли, компаний',stats.opened],['Увидели, компаний',stats.views],
    ['Заинтересовались, компаний',stats.interested],['Скрыли, компаний',stats.hidden],
    ['Жалобы, компаний',stats.complaints],['Запросы КП',stats.requests],
    ['Ответы',stats.answers],['Выбранные КП',stats.selected],
    ['По акту, руб.',money(final?.provided)],
    ['Цена запроса по акту, руб.',final && stats.requests?money(Math.round(final.provided/stats.requests)):''],
  ];
  for(const g of groups || []){
    rows.push(['Открыли вариант '+g.arm,g.opened],['Заинтересовались вариантом '+g.arm,g.clicks]);
  }
  return '\uFEFF'+rows.map(row=>row.map(cell).join(';')).join('\r\n')+'\r\n';
}

export function downloadPlacementCsv(row){
  const text=placementCsv(row);
  if(!text)return;
  const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='placement-'+row.snapshot.number+'.csv';
  try{
    document.body.appendChild(link);
    link.click();
  }finally{
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
}
