import React,{useState} from 'react';

const number=value=>value==null?'—':Number(value).toLocaleString('ru-RU',{maximumFractionDigits:8});
const cash=value=>value==null?'—':number(value)+' ₽';

export default function Review({report,onChange,busy}) {
  const [issuesOnly,filter]=useState(false);
  const issue=line=>line.reason || Number(line.delta)>0 || line.aboveQuantity;
  const rows=report.lines.filter(line=>!issuesOnly || issue(line));
  const amount=value=>report.currency==='643'?cash(value):number(value);
  return <div className="saby-review">
    <header>
      <h3>Сверка №{report.number} от {report.doc_date}</h3>
      <label>Сравнить со сметой
        <select value={report.basis} onChange={e=>onChange(e.target.value)} disabled={busy}>
          <option value="net">УПД без НДС</option><option value="gross">УПД с НДС</option>
        </select>
      </label>
    </header>
    <p>{report.party} · По документу {amount(report.amount)} {report.currency!=='643' && '· валюта '+(report.currency || 'не указана')}</p>
    {!report.balanced && <div role="alert">Строки не сходятся с итогом УПД или суммы неполные.</div>}
    {report.correction && <div role="alert">Исправленный документ. Сверьте с предыдущей версией.</div>}
    <div className="saby-totals">
      <span>Сравнено строк <strong>{report.compared} из {report.lines.length}</strong></span>
      <span>Выше сметы по цене <strong>{report.compared?cash(report.over):'—'}</strong></span>
    </div>
    <p>Проверьте, как учтён НДС в смете. Сумма превышений рассчитана по объёму этого УПД, без зачёта экономии по другим строкам.</p>
    <div>
      <b>Склад объекта</b>
      {!report.receipts.length && <p>По номеру и дате совпадений не найдено. Проверьте фактическую приёмку.</p>}
      {report.receipts.map(row=><p key={row.id}>Совпали номер и дата · запись №{row.id} · {row.supplier} · {cash(row.amount)}. Сверьте поставщика и состав.</p>)}
    </div>
    <label><input type="checkbox" checked={issuesOnly} onChange={e=>filter(e.target.checked)}/> Только расхождения и строки для проверки</label>
    {!rows.length && <p>Расхождений в сравнённых строках нет.</p>}
    {rows.map(line=><article key={line.index}>
      <b>{line.index}. {line.name || 'Без названия'}</b>
      <div>{number(line.quantity)} {line.unit} · Без НДС {amount(line.net)} · НДС {line.tax || '—'} · Всего {amount(line.gross)}</div>
      {line.plan && <div>Смета «{line.plan.estimate}» · {line.plan.package} · {line.plan.name} · план {number(line.plan.quantity)} {line.unit}</div>}
      {line.reason?<div className="saby-flag">{line.reason}</div>:<>
        <div>Цена за единицу · УПД {cash(line.actualPrice)} · смета {cash(line.planPrice)}</div>
        <b className={Number(line.delta)>0?'saby-flag':''}>{Number(line.delta)>0?'Дороже на '+cash(line.delta):
          Number(line.delta)<0?'Дешевле на '+cash(-line.delta):'Цена совпадает'}</b>
      </>}
      {line.aboveQuantity && <div className="saby-flag">Объём в УПД превышает план сметы</div>}
      <div>{line.requests.length?'Похожие открытые заявки · '+line.requests.map(r=>'№'+r.id+' · '+number(r.quantity)+' '+line.unit+' · '+r.status).join(' / '):'Совпадений в открытых заявках не найдено'}</div>
    </article>)}
  </div>;
}
