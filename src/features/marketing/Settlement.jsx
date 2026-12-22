import {useState} from 'react';
import {rub} from './placementDocuments';

const duration=seconds=>Math.floor(seconds/3600)+' ч '+Math.floor(seconds%3600/60)+' мин '+seconds%60+' с';
export const asInput=value=>(value/100).toFixed(2).replace('.',',');

function kopecks(value){
  if(!/^[0-9]{1,10}([.,][0-9]{1,2})?$/.test(value))return null;
  const [whole,decimal='']=value.split(/[.,]/);
  return Number(whole)*100+Number(decimal.padEnd(2,'0'));
}

function Summary({row}){
  const {actual,planned,suggested,offer}=row.reconciliation;
  return <div>
    <p>По заказу {duration(planned)}. Показ был включён {duration(actual)}. Простой {duration(Math.max(0,planned-actual))}.</p>
    <p>Пропорционально времени · {rub(suggested)}. Это ориентир. Условия договора могут отличаться.</p>
    {offer && <>
      <strong>{({pending:'На согласовании',accepted:'Сумма согласована',returned:'Расчёт возвращён'})[offer.status]} · {rub(offer.provided)}</strong>
      <p>Основание · {offer.settlement}</p>
      {offer.reason && <p>Замечание рекламодателя · {offer.reason}</p>}
      <p>Остаток после возвратов · {rub(row.balance)}. Ещё к возврату · {rub(Math.max(0,row.balance-offer.provided))}.</p>
    </>}
  </div>;
}

export function SettlementDecision({row,decide}){
  const [reason,setReason]=useState('');
  const offer=row.reconciliation?.offer;
  if(!offer)return null;
  const answer=accept=>decide({settlement:true,revision:row.revision,accept,reason:accept?'':reason.trim()},accept?
    'Согласовать услуги на '+rub(offer.provided)+' и остаток к возврату '+rub(offer.refund)+'? Списание и возврат автоматически не выполняются.':
    'Вернуть расчёт площадке на доработку?');
  return <div>
    <h4>Сверка суммы по акту</h4>
    <Summary row={row}/>
    {offer.status==='pending' && row.status!=='review' && <div className="mp-row">
      <button type="button" className="mp-main" onClick={()=>answer(true)}>Согласовать сумму</button>
      <label>Причина возврата расчёта<input maxLength={240} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <button type="button" disabled={reason.trim().length<4} onClick={()=>answer(false)}>Вернуть расчёт</button>
    </div>}
  </div>;
}

export function SettlementForm({row,action}){
  const calc=row.reconciliation;
  const offer=calc?.offer;
  const [provided,setProvided]=useState(offer?asInput(offer.provided):row.balance===0?'0':'');
  const [basis,setBasis]=useState(offer?.settlement || '');
  const [ai,setAi]=useState('');
  const [fees,setFees]=useState('');
  const amount=kopecks(provided);
  const valid=amount!==null && amount<=Math.min(row.balance,row.snapshot.price) && !row.state.review;
  const required=calc && amount>0 && (calc.actual<calc.planned || amount<row.snapshot.price || !!offer);
  const matches=offer?.provided===amount && offer?.settlement===basis.trim();
  const canClose=valid && amount===row.balance && (!required || (matches && offer.status==='accepted'));
  const terms={provided,settlement:basis.trim()};
  return <details>
    <summary>Сверка и закрытие</summary>
    {calc && <Summary row={row}/>}
    {calc && calc.actual===0 && <p>Показ не начинался. Верните остаток и закройте акт с нулевой суммой.</p>}
    <div className="mk-actions">
      <label>Оказано, ₽<input inputMode="decimal" value={provided} onChange={e=>setProvided(e.target.value)}/></label>
      {calc?.actual>0 && <button type="button" onClick={()=>setProvided(asInput(calc.suggested))}>Подставить по времени</button>}
      <label>Основание суммы при неполном сроке (видно партнёру)<input maxLength={320}
        value={basis} onChange={e=>setBasis(e.target.value)}/></label>
      {calc?.actual>0 && action('offer','Направить расчёт рекламодателю',terms,
        !valid || !amount || basis.trim().length<8 || (matches && offer.status!=='returned'),
        'Отправить расчёт на '+rub(amount)+'? '+(offer?'Прежнее решение больше не действует. ':'')+'Возврат проводится отдельно.')}
    </div>
    {calc && amount!==null && amount<row.balance && <p>К возврату по введённой сумме · {rub(row.balance-amount)}. После согласования оформите возврат и завершите проверку.</p>}
    {amount!==null && amount>Math.min(row.balance,row.snapshot.price) && <p>Проверьте сумму. Она превышает остаток или цену заказа.</p>}
    {required && (!matches || offer.status!=='accepted') && <p>Для акта требуется подтверждение суммы и основания директором рекламодателя. Укажите основание от 8 символов.</p>}
    <p>Учебные расходы видны только владельцу. Если расходов нет, введите ноль.</p>
    <div className="mk-actions">
      <label>Расходы на ИИ, ₽<input inputMode="decimal" value={ai} onChange={e=>setAi(e.target.value)}/></label>
      <label>Обязательные платежи, ₽<input inputMode="decimal" value={fees} onChange={e=>setFees(e.target.value)}/></label>
      {action('close','Закрыть период и оформить акт',{...terms,aiCost:ai,fees},!canClose || !ai || !fees)}
    </div>
  </details>;
}
