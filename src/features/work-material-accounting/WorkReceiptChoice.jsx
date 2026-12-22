import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';

const units = value => Math.round(Number(value) * 1e6);
const display = value => Number(value).toLocaleString('ru-RU', {maximumFractionDigits:6});
const button = {borderRadius:8, border:'1px solid #cbd5e1', padding:12, cursor:'pointer', fontSize:15};
let choosing = false;

export function WorkReceiptChoice({lines, finish}) {
  const [amounts, setAmounts] = useState({});
  const allocated = new Map();
  let valid = true;
  const selections = lines.map(({row, sources}, index)=>{
    const parts = [];
    let sum = 0;
    for (const s of sources) {
      const raw = amounts[index+'-'+s.invoiceId] ?? (sources.length === 1 ? String(row.personalQuantity) : '');
      if (!raw.trim()) continue;
      const quantity = raw.trim().replace(',', '.');
      const value = units(quantity);
      const used = (allocated.get(s.invoiceId) || 0) + value;
      if (!/^\d+(?:\.\d{1,6})?$/.test(quantity) || !(value > 0) || used > units(s.available)) valid = false;
      allocated.set(s.invoiceId, used);
      sum += value;
      parts.push({invoiceId:s.invoiceId, expectedReturned:s.returned, quantity});
    }
    if (sources.length && sum !== units(row.personalQuantity)) valid = false;
    return {row, parts, sum};
  });
  return <div style={{color:'#172438',background:'#fff',padding:16,fontSize:15,overflowWrap:'anywhere'}}>
    <h3 style={{marginTop:0}}>Расход по накладным</h3>
    <p>Укажите, сколько взяли из каждой партии. Неиспользованные поля оставьте пустыми.</p>
    {lines.map(({row, sources, title},i)=><section key={i} style={{borderTop:'1px solid #ddd',padding:'12px 0'}}>
      <div>{title}</div>
      <b>{row.name} · {display(row.quantity)} {row.unit}</b>
      <div>У мастера {display(row.personalQuantity)} {row.unit} · Со склада {display(row.warehouseQuantity)} {row.unit}</div>
      {!sources.length && row.personalQuantity > 0 && <p>По этому материалу подтверждённых накладных нет. Расход из общего остатка мастера.</p>}
      {sources.map(s=>{
        const key = i+'-'+s.invoiceId;
        return <label key={key} style={{display:'block', margin:'10px 0'}}>
          № {s.number || s.invoiceId} · {s.supplier} · ID {s.invoiceId} · доступно {display(s.available)} {row.unit}
          <input value={amounts[key] ?? (sources.length === 1 ? String(row.personalQuantity) : '')}
            inputMode="decimal" autoComplete="off" placeholder="0"
            onChange={e=>setAmounts({...amounts,[key]:e.target.value})}
            style={{display:'block',fontSize:16,width:'100%',boxSizing:'border-box',padding:9,marginTop:5}}/>
        </label>;
      })}
      {!!sources.length && <b>Распределено {display(selections[i].sum / 1e6)} из {display(row.personalQuantity)} {row.unit}</b>}
    </section>)}
    {!valid && <p role="alert">Проверьте итог по работе и остаток каждой партии по всем работам.</p>}
    <div style={{alignItems:'center',display:'flex',flexWrap:'wrap',gap:8}}>
      <button type="button" style={{...button,background:valid?'#14584c':'#667385',color:'white'}}
        disabled={!valid} onClick={()=>finish(selections)}>Отправить и списать</button>
      <button type="button" style={button} onClick={()=>finish(null)}>Отмена</button>
    </div>
  </div>;
}

function choose(lines) {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label','Расход по накладным');
  Object.assign(dialog.style, {width:'min(92vw, 460px)',maxHeight:'86vh',padding:'0',border:'none',
    borderRadius:'12px',position:'fixed',inset:'0',margin:'auto',overflowY:'auto',zIndex:2147483647});
  document.body.appendChild(dialog);
  const root = createRoot(dialog);
  return new Promise(resolve=>{
    function finish(selections) {
      root.unmount();
      dialog.remove();
      resolve(selections);
    }
    dialog.oncancel = e=>{ e.preventDefault(); finish(null); };
    root.render(<WorkReceiptChoice lines={lines} finish={finish}/>);
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open','');
  });
}

export async function confirmWorkReceipts({groups, titles, project, user, transfers, headers, API, fallback}) {
  if (choosing) return false;
  choosing = true;
  try {
    const cards = new Map();
    const lines = [];
    for (const [index, group] of groups.entries()) {
      for (const row of group) {
        delete row.personalReceipts;
        delete row.receiptsConfirmed;
        const command = {projectId:project.id, projectName:project.name, materialName:row.name,
          workPackage:row.workPackage || 'Основная', unit:row.unit, previewOnly:true};
        const key = JSON.stringify(command);
        if (row.personalQuantity > 0 && !cards.has(key) && transfers.some(t=>t.signed && t.invoiceId &&
            Number(t.toUserId) === Number(user.id) && t.projectName === project.name && t.materialName === row.name)) {
          const res = await fetch(API+'/material-transfers/return', {
            method:'POST', credentials:'include', headers, body:key
          });
          const data = await res.json().catch(()=>null);
          if (!res.ok || !Array.isArray(data?.sources) || data.projectId !== Number(project.id) ||
              data.companyId !== Number(headers['X-Company-Id'])) {
            throw new Error('Не удалось сверить накладные. Обновите материалы и проверьте компанию.');
          }
          cards.set(key, data.sources);
        }
        lines.push({row, title:titles[index], sources:row.personalQuantity > 0 ? cards.get(key) || [] : []});
      }
    }
    if (!lines.some(line=>line.sources.length)) return fallback(groups);
    const selected = await choose(lines);
    if (!selected) return false;
    for (const {row, parts} of selected) {
      if (parts.length) {
        row.personalReceipts = parts;
        row.receiptsConfirmed = true;
      }
    }
    return true;
  } finally {
    choosing = false;
  }
}
