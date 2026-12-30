import React from 'react';
import {estimateItemTotal} from '../utils/estimateUtils';
import {formatRub} from '../utils/formatMoney';

export default function EstimateLinesPreview({sections,showMoney=true}) {
  const [offset,setOffset]=React.useState(0);
  const rows=React.useMemo(()=>(sections||[]).flatMap(s=>(s.items||[]).map(item=>({section:s.name,item}))),[sections]);
  React.useEffect(()=>setOffset(0),[rows]);
  const limit=25;
  return <div aria-label="Позиции сметы">
    <ol start={offset+1}>{rows.slice(offset,offset+limit).map(({section,item},i)=>
      <li key={i}>{section} · {item.sourceCode} {item.name} — {item.quantity} {item.unit}
        {showMoney && <> · {formatRub(estimateItemTotal(item))}</>}</li>)}</ol>
    {rows.length>limit && <>
      <button type="button" disabled={!offset} onClick={()=>setOffset(offset-limit)}>Назад</button>
      <button type="button" disabled={offset+limit>=rows.length} onClick={()=>setOffset(offset+limit)}>Далее</button>
    </>}
    {showMoney && <p>Всего по позициям {formatRub(rows.reduce((sum,{item})=>sum+estimateItemTotal(item),0))}</p>}
  </div>;
}
