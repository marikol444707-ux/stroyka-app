import React, { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';

export function formatRussianPeriod(value, kind) {
  const pattern = kind === 'month' ? /^(\d{4})-(\d{2})$/ : /^(\d{4})-(\d{2})-(\d{2})$/;
  const match = String(value || '').match(pattern);
  return match ? match.slice(1).reverse().join('.') : '';
}

// Return null for incomplete or invalid dates, never normalise overflow into
// another month/day. An empty date clears the filter; a closing month must be complete.
export function parseRussianPeriod(value, kind) {
  const text = value.trim();
  const monthOnly = kind === 'month';
  if (!text) return monthOnly ? null : '';
  const isoPattern = monthOnly ? /^\d{4}-\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/;
  const pattern = monthOnly ? /^(\d{2})[.]?(\d{4})$/ : /^(\d{2})[.]?(\d{2})[.]?(\d{4})$/;
  const match = text.match(pattern);
  const iso = isoPattern.test(text) ? text : match ? match.slice(1).reverse().join('-') : null;
  if (!iso) return null;
  const [year, month, day] = iso.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12) return null;
  if (!monthOnly) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (day < 1 || day > days[month - 1]) return null;
  }
  return iso;
}

// A document write must have a complete canonical ISO day, not the last
// valid filter value from a partially edited field.
export function isDocumentDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && parseRussianPeriod(value, 'date') === value;
}

export default function RussianPeriodField({kind = 'date', label, value = '', onChange, style, required = false, onValidityChange}) {
  const id = useId();
  const nativeRef = useRef(null);
  const [draft, setDraft] = useState(() => formatRussianPeriod(value, kind));
  const [pickerAvailable, setPickerAvailable] = useState(() =>
    typeof HTMLInputElement !== 'undefined' && typeof HTMLInputElement.prototype.showPicker === 'function');
  useEffect(() => setDraft(formatRussianPeriod(value, kind)), [value, kind]);

  const placeholder = kind === 'month' ? 'мм.гггг' : 'дд.мм.гггг';
  const parsed = parseRussianPeriod(draft, kind);
  const invalid = parsed === null || (required && !parsed);
  useEffect(() => { onValidityChange?.(!invalid); }, [invalid, onValidityChange]);
  const update = text => {
    setDraft(text);
    const iso = parseRussianPeriod(text, kind);
    const valid = iso !== null && (!required || Boolean(iso));
    onValidityChange?.(valid);
    if (!valid) return;
    if (iso !== value) onChange(iso);
    setDraft(formatRussianPeriod(iso, kind));
  };

  return <div style={{minWidth:0}}>
    <label htmlFor={id} style={{display:'block',fontSize:'12px',fontWeight:600,marginBottom:4}}>{label}</label>
    <div style={{display:'flex',gap:4,alignItems:'stretch',position:'relative',minWidth:0}}>
      <input id={id} type="text" inputMode="numeric" autoComplete="off" placeholder={placeholder}
        required={required} aria-invalid={invalid || undefined} aria-describedby={invalid ? id + '-error' : undefined}
        value={draft} onChange={event => update(event.target.value)}
        style={{...style,marginBottom:0,minWidth:0,width:'100%',flex:'1 1 0',boxSizing:'border-box'}} />
      {pickerAvailable && <>
        <button type="button" aria-label={label + ' — календарь'} title="Открыть календарь"
          onClick={() => {try { nativeRef.current.showPicker(); } catch {setPickerAvailable(false);}}}
          style={{...style,marginBottom:0,flex:'0 0 36px',width:36,padding:0,display:'grid',placeItems:'center',cursor:'pointer'}}>
          <CalendarDays size={16} aria-hidden="true"/>
        </button>
        <input ref={nativeRef} tabIndex={-1} aria-hidden="true" type={kind} value={value || ''}
          onChange={event => update(event.target.value)}
          style={{position:'absolute',right:0,bottom:0,width:1,height:1,opacity:0,pointerEvents:'none'}}/>
      </>}
    </div>
    {invalid && <div id={id + '-error'} role="status" style={{fontSize:'11px',marginTop:4}}>
      {required ? <>Введите корректную дату ({placeholder}). Сохранение недоступно.</> : <>Введите {placeholder}. Применённый период: {formatRussianPeriod(value, kind) || 'не задан'}.</>}
    </div>}
  </div>;
}
