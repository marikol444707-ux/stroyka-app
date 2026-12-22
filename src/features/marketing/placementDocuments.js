const rub=kop=>kop==null?'—':(kop/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
const date=value=>value.split('-').reverse().join('.');
const period=item=>date(item.starts)+' — '+date(item.ends);
const labels={expired:'Бронь истекла',blocked:'Ожидает проверки',review:'Нужна сверка',cancelled:'Отменён',running:'Учебный показ',
  scheduled:'Запланирован',ready:'Готов к запуску',ended:'Завершён',closed:'Закрыт'};

export function documentText(row,kind){
  const d=row.snapshot;
  const closed=row.state.closed;
  const lines=['УЧЕБНЫЙ ОБРАЗЕЦ · НЕ ДЛЯ ОПЛАТЫ',kind+' № '+d.number,'Дата выпуска '+date(kind==='Акт'?closed.date:d.issued),'',
    'Исполнитель · '+d.seller.name,d.seller.bank+' · '+d.seller.signer,'',
    'Рекламодатель и плательщик · '+d.buyer.name,d.buyer.bank+' · '+d.buyer.signer,'',
    d.placement,'«'+d.title+'» · версия '+row.version];
  if(d.audienceLabel)lines.push('Аудитория · '+d.audienceLabel);
  if(d.alternative)lines.push('Заголовок Б · '+d.alternative);
  if(d.description)lines.push(d.description,d.conditions);
  if(kind==='Отчёт'){
    const s=row.stats;
    lines.push(period(row),closed?'На дату закрытия '+date(closed.date):'Предварительные данные',
      'Открыли '+s.opened+' · увидели '+s.views+' · заинтересовались '+s.interested+' компаний',
      'Запросы КП '+s.requests+' · ответы '+s.answers+' · выбранные КП '+s.selected,
      'Скрыли '+s.hidden+' · пожаловались '+s.complaints+' компаний',
      'Цена запроса по акту '+(closed && s.requests?rub(Math.round(closed.provided/s.requests)):'—'));
    for(const group of row.groups || [])lines.push(group.arm+' · отклик '+group.clicks+' из '+group.opened);
    return lines.join('\n');
  }
  if(kind==='Акт'){
    if(closed.seconds!=null)lines.push('Размещение включено в пределах срока · '+closed.seconds+' с');
    if(closed.acceptedAt)lines.push('Сумма согласована директором рекламодателя · '+
      new Date(closed.acceptedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК');
    if(closed.settlement)lines.push('Основание суммы · '+closed.settlement);
    if(row.state.receipt)lines.push('Учебная маркировка А · '+row.state.receipt);
    if(row.state.receiptB)lines.push('Учебная маркировка Б · '+row.state.receiptB);
    lines.push(period(row),'Услуги оказаны на сумму '+rub(closed.provided),
      'Поступило '+rub(row.paid),'Возвращено '+rub(row.refunded),'Остаток к сверке '+rub(row.balance-closed.provided));
  }else{
    lines.push(period(d),'Стоимость размещения '+rub(d.price),d.terms);
    if(kind==='Допсоглашения') row.state.history.forEach((item,index)=>
      lines.push('Перенос № '+(index+1)+' от '+date(item.date)+' · '+period(item)));
  }
  return lines.join('\n');
}

export function printDocument(row,kind){
  const win=window.open('','_blank');
  if(!win){window.alert('Разрешите открытие окна для печати.');return;}
  win.opener=null;
  win.document.title=kind+' · '+row.snapshot.number;
  const text=win.document.createElement('pre');
  text.style.cssText='font:16px/1.6 system-ui;white-space:pre-wrap;overflow-wrap:anywhere;margin:32px';
  text.textContent=documentText(row,kind);
  win.document.body.appendChild(text);
  win.print();
}

export {rub,period,labels};
