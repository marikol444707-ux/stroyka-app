import React, {useRef} from 'react';
import {Search, X} from 'lucide-react';

const LIMIT = 30;

function resultHint(total, count, query) {
  if (!total) return 'За последние 30 дней нет подтверждённых работ.';
  if (query.trim().length === 1) return 'Введите ещё один символ для поиска.';
  if (!count) return 'Работы не найдены. Измените запрос или очистите поиск.';
  if (count > LIMIT) return 'Показаны первые ' + LIMIT + ' из ' + count + '. Уточните поиск.';
  return query.trim() ? 'Найдено работ — ' + count : '';
}

export default function CabinetWorkSearch({
  entries, query = '', onChange, matchSearch, includeMaster = false, C, inp, children,
}) {
  const input = useRef(null);
  const label = includeMaster ? 'Поиск работы или мастера' : 'Поиск работы';
  const matches = entries.filter(entry => includeMaster
    ? matchSearch(query, entry.description, entry.masterName || entry.master_name)
    : matchSearch(query, entry.description));
  const hint = resultHint(entries.length, matches.length, query);
  return <>
    <div style={{position:'relative', marginBottom:8}}>
      <Search aria-hidden="true" size={16} style={{position:'absolute', left:10, top:14, color:C.textMuted, pointerEvents:'none'}} />
      <input ref={input} aria-label={label} placeholder={label} value={query}
        onChange={event => onChange(event.target.value)}
        style={{...inp, marginBottom:0, padding:'8px 44px 8px 34px', height:44, fontSize:16, outline:'revert'}} />
      {query && <button type="button" aria-label="Очистить поиск работ"
        onClick={() => { onChange(''); input.current?.focus(); }}
        style={{position:'absolute', right:0, top:0, width:44, height:44, display:'grid', placeItems:'center', border:0, background:'transparent', color:C.textSec, cursor:'pointer'}}>
        <X size={18} aria-hidden="true" />
      </button>}
    </div>
    <div role="status" style={{fontSize:13, color:C.textSec, marginBottom:hint ? 8 : 0}}>{hint}</div>
    <div style={{maxHeight:320, overflowY:'auto', overflowWrap:'anywhere'}}>
      {matches.slice(0, LIMIT).map(children)}
    </div>
  </>;
}
