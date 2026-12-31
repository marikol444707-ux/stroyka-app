import SubmitButton from './common/SubmitButton';
import React, { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { formatRub, roundKopecks } from '../utils/formatMoney';
import { acceptanceQuantity } from '../features/work-journal/acceptanceQuantity';

export default function ConfirmWorkAcceptanceModal({
  confirmingEntry,
  confirmAcceptedQty,
  setConfirmAcceptedQty,
  confirmComment,
  setConfirmComment,
  setConfirmingEntry,
  confirmJ,
  normalizeMeasure,
  toNum,
  C,
  card,
  inp,
  btnO,
  btnG,
}) {
  const [proposedMaterials, setProposedMaterials] = useState([]);
  const initializedEntryRef = useRef(null);
  useEffect(() => {
    const raw = confirmingEntry?._proposedMaterials;
    const parsed = Array.isArray(raw) ? raw : [];
    const plan = acceptanceQuantity(toNum(confirmingEntry?.quantity || 0));
    const accepted = acceptanceQuantity(toNum(confirmAcceptedQty || 0));
    const ratio = plan > 0 ? accepted / plan : 1;
    if (initializedEntryRef.current !== confirmingEntry) {
      initializedEntryRef.current = confirmingEntry;
      setProposedMaterials(parsed
        .filter(m => m && m.name && Number(m.quantity) > 0)
        .map(m => {
          const baseQuantity = Number(m.quantity);
          return {
            ...m,
            _baseQuantity: baseQuantity,
            _edited: false,
            quantity: acceptanceQuantity(baseQuantity * ratio),
            unit: m.unit || 'шт',
          };
        }));
      return;
    }
    setProposedMaterials(items => items.map(item => (
      item._edited
        ? item
        : {...item, quantity: acceptanceQuantity(item._baseQuantity * ratio)}
    )));
  }, [confirmingEntry, confirmAcceptedQty, toNum]);
  if (!confirmingEntry) return null;

  const e = confirmingEntry;
  // ЖПР хранит пустой расход как null, старые записи могут содержать JSON.
  // Отсутствие самого поля не говорит ни о расходе, ни об остатках.
  const emptyUsage = (Number(e.estimateId) > 0 || e.issuedSource === 'manual') && (
    e.materialsUsed === null ||
    (Array.isArray(e.materialsUsed) && e.materialsUsed.length === 0) ||
    (typeof e.materialsUsed === 'string' && /^\s*\[\s*\]\s*$/.test(e.materialsUsed))
  );
  const plan = acceptanceQuantity(toNum(e.quantity || 0));
  const accepted = acceptanceQuantity(toNum(confirmAcceptedQty || 0));
  const ppu = Number(e._ppu || e.pricePerUnit || 0) || (plan > 0 ? Number(e.total || 0) / plan : 0);
  const newTotal = roundKopecks(accepted * ppu);
  const diff = acceptanceQuantity(plan - accepted);
  const partial = diff > 0 && accepted > 0;
  const blocked = !Number.isFinite(accepted) || diff < 0 || accepted <= 0 || (partial && !confirmComment?.trim());
  const commentLabel = partial ? 'Причина неполной приёмки' : 'Комментарий (необязательно)';
  const norm = normalizeMeasure(plan, e.unit);
  const planNorm = norm.qty;
  const unitNorm = norm.unit;
  const factor = norm.factor;
  const acceptedNorm = acceptanceQuantity(accepted * factor);
  const ppuNorm = factor > 1 ? (ppu / factor) : ppu;
  const diffNorm = diff * factor;

  return (
    <div style={{position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.55)',display:'flex',justifyContent:'center',alignItems:'center',zIndex:1500,boxSizing:'border-box',paddingTop:'max(20px, var(--safe-top))',paddingRight:'max(20px, var(--safe-right))',paddingBottom:'max(20px, var(--safe-bottom))',paddingLeft:'max(20px, var(--safe-left))'}}>
      <div role="dialog" aria-labelledby="work-accept-title" style={{
        ...card, boxSizing:'border-box', padding:'clamp(14px, 4vw, 24px)', width:'min(480px,100%)',
        minWidth:0, maxHeight:'100%', overflowY:'auto', overflowWrap:'anywhere', overscrollBehavior:'contain',
      }}>
        <h3 id="work-accept-title" style={{color:C.text,margin:'0 0 8px',fontWeight:'700'}}>Принять работу мастера</h3>
        <p style={{color:C.textSec,fontSize:'12px',margin:'0 0 14px'}}>{(e.masterName||e.master_name||'—')+' · '+e.project}</p>
        <div style={{padding:'10px 12px',backgroundColor:C.bg,borderRadius:'8px',marginBottom:'12px'}}>
          <b style={{color:C.text,fontSize:'13px',display:'block'}}>{e.description}{e.issuedSource === 'manual' ? ' · вне сметы' : ''}</b>
          <p style={{color:C.textSec,fontSize:'11px',margin:'4px 0 0'}}>Мастер заявил: <b style={{color:C.text}}>{planNorm.toLocaleString('ru-RU',{maximumFractionDigits:3})+' '+unitNorm+' × '+formatRub(ppuNorm) + ' = '+formatRub(plan*ppu)}</b></p>
          {factor>1&&<p style={{color:C.textMuted,fontSize:'10px',margin:'2px 0 0'}}>в смете единица: «{e.unit}» (коэф. ×{factor})</p>}
        </div>
        {emptyUsage && (
          <div style={{padding:'10px 12px', marginBottom:'12px', borderRadius:'8px', backgroundColor:C.warningLight,
            border:'1px solid '+C.warningBorder, color:C.text, fontSize:'13px', lineHeight:1.45}}>
            <strong>Норма расхода материалов не найдена.</strong>{' '}
            Проверьте ресурс позиции сметы и выберите складскую единицу перед приёмкой. Сервер не запишет расход с нулевой стоимостью.
          </div>
        )}
        {proposedMaterials.length > 0 && (
          <div style={{padding:'10px 12px', marginBottom:'12px', borderRadius:'8px', backgroundColor:C.bg,
            border:'1px solid '+C.border, color:C.text, fontSize:'12px'}}>
            <strong style={{display:'block',marginBottom:'7px'}}>Расход материалов по норме — проверьте перед приёмкой</strong>
            {proposedMaterials.map((material, index) => (
              <div key={index} style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) 72px 92px',gap:'6px',alignItems:'center',marginBottom:'6px'}}>
                <span title={material.name} style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{material.name}</span>
                <input aria-label={'Единица '+material.name} value={material.unit || ''}
                  onChange={ev=>setProposedMaterials(items=>items.map((item,i)=>i===index?{...item,unit:ev.target.value,_edited:true}:item))}
                  style={{...inp,padding:'6px',minWidth:0}} />
                <input aria-label={'Количество '+material.name} type="number" step="any" min="0" value={material.quantity}
                  onChange={ev=>setProposedMaterials(items=>items.map((item,i)=>i===index?{...item,quantity:toNum(ev.target.value),_edited:true}:item))}
                  style={{...inp,padding:'6px',minWidth:0}} />
              </div>
            ))}
            <p style={{color:C.textMuted,fontSize:'11px',margin:'3px 0 0'}}>Списание пойдёт с личной выдачи мастера, затем со склада объекта. Нельзя молча принять неизвестную единицу.</p>
          </div>
        )}
        <label htmlFor="work-accept-quantity" style={{display:'block',color:C.textSec,fontSize:'12px',marginBottom:'4px'}}>Фактически принято ({unitNorm||'шт'})</label>
        <input id="work-accept-quantity" type='number' step='any' inputMode='decimal' value={confirmAcceptedQty === '' ? '' : String(acceptedNorm)} onChange={ev=>{const v=ev.target.value;setConfirmAcceptedQty(v === '' ? '' : String(toNum(v)/factor));}} max={planNorm} min={0} style={{...inp,fontSize:'18px',fontWeight:'700'}}/>
        {diff>0&&accepted>=0&&<p style={{color:C.textSec,fontSize:'12px',margin:'-4px 0 10px'}}>⚠️ Недоделано: <b>{diffNorm.toLocaleString('ru-RU',{maximumFractionDigits:3})+' '+unitNorm+' = '+formatRub(diff*ppu)}</b> — мастеру нужно доделать</p>}
        {diff===0&&<p style={{color:C.textSec,fontSize:'12px',margin:'-4px 0 10px'}}>Указан полный объём</p>}
        {diff<0&&<p style={{color:C.danger,fontSize:'12px',margin:'-4px 0 10px'}}>Нельзя принять больше чем заявлено</p>}
        <div style={{padding:'10px 12px',backgroundColor:C.successLight,borderRadius:'8px',marginBottom:'12px',border:'1.5px solid '+C.successBorder}}>
          <p style={{color:C.text,fontSize:'12px',margin:0}}>К оплате мастеру: <b style={{color:C.text,fontSize:'16px'}}>{formatRub(newTotal)}</b></p>
        </div>
        <textarea aria-label={commentLabel} required={partial} placeholder={commentLabel} value={confirmComment} onChange={ev=>setConfirmComment(ev.target.value)} style={{...inp,height:'60px',resize:'vertical',marginBottom:'12px'}}/>
        <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px'}}>
          <SubmitButton onClick={()=>{
            const materials = proposedMaterials
              .filter(m=>m.name && Number(m.quantity)>0)
              .map(({_baseQuantity, _edited, ...m})=>({...m,quantity:toNum(m.quantity),unit:m.unit||'шт'}));
            confirmJ(e,accepted,confirmComment,...(materials.length ? [materials] : []));
          }} disabled={blocked} style={{...btnO,background:'#006b51',minHeight:'44px',opacity:blocked?0.5:1,flex:'1 1 210px',justifyContent:'center'}}><Check size={14}/>Принять и подтвердить</SubmitButton>
          <button onClick={()=>{setConfirmingEntry(null);setConfirmAcceptedQty('');setConfirmComment('');}} style={{...btnG,minHeight:'44px',flex:'1 0 auto'}}>Отмена</button>
        </div>
        <p style={{color:C.textMuted,fontSize:'12px',margin:'10px 0 0',lineHeight:1.4}}>Подтверждение фиксирует принятый объём. Оплата оформляется отдельным актом.</p>
      </div>
    </div>
  );
}
