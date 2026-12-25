import React, { useState } from 'react';
import { X } from 'lucide-react';

export default function GeneratePricelistModal({
  showGeneratePricelist,
  setShowGeneratePricelist,
  generatingPricelist,
  setGeneratingPricelist,
  C,
  card,
  inp,
  btnO,
  btnG,
  generatePricelistForm,
  setGeneratePricelistForm,
  API,
  loadAll,
  setSelectedPricelist,
  loadPricelistItems,
}) {
  const mounted = React.useRef(false);
  React.useEffect(()=>{
    mounted.current = true;
    return ()=>{ mounted.current = false; };
  },[]);
  const [draft,setDraft] = useState(null);
  const [confirmed,setConfirmed] = useState(false);
  const [error,setError] = useState('');
  if (!showGeneratePricelist) return null;

  const close = () => setShowGeneratePricelist(false);
  const ready = draft && draft.items.every(item=>item.unit.trim() && item.unit.length<=50 && Number.isFinite(Number(item.price)) && Number(item.price)>0);
  const changeItem = (index,patch) => {
    setConfirmed(false);
    setDraft({...draft,items:draft.items.map((item,i)=>i===index ? {...item,...patch} : item)});
  };

  async function submit() {
    if (generatingPricelist || (draft ? !ready || !confirmed : !generatePricelistForm.description.trim())) return;
    setGeneratingPricelist(true);
    setError('');
    const payload = draft ? {
      name:draft.name, description:draft.description, forWho:draft.forWho, coefficient:draft.coefficient,
      draftCompanyId:draft.companyId, pricesConfirmed:true,
      reviewedItems:draft.items.map(item=>({...item,price:Number(item.price)})),
    } : generatePricelistForm;
    try {
      const response = await fetch(API+(draft ? '/pricelists' : '/ai-generate-pricelist'), {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
      });
      const data = await response.json();
      if (!mounted.current) return;
      if (!response.ok) throw new Error(typeof data.detail==='string' ? data.detail : 'Проверьте позиции, единицы и цены.');
      if (!draft) {
        if (!data.ok || !data.companyId || !data.items?.length || data.id) {
          throw new Error('Сервер не вернул черновик. Обновите список прайсов.');
        }
        setDraft({...generatePricelistForm,name:data.name,companyId:data.companyId,items:data.items});
        return;
      }
      if (!data.id) throw new Error('Сохранение не подтверждено. Проверьте список прайсов.');
      setSelectedPricelist(data);
      try {
        await loadAll();
        if (mounted.current) await loadPricelistItems(data.id);
      } catch {
        alert('Прайс сохранён. Обновите список, чтобы увидеть позиции.');
      }
      if (mounted.current) close();
    } catch (e) {
      setConfirmed(false);
      setError(e.message);
    } finally {
      setGeneratingPricelist(false);
    }
  }

  return (
    <div onClick={()=>!generatingPricelist&&setShowGeneratePricelist(false)} style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',zIndex:650,display:'flex',alignItems:'center',justifyContent:'center'}}>
      <div onClick={e=>e.stopPropagation()} className='mobile-modal' style={{...card,padding:'22px',width:'520px',margin:'20px',maxHeight:'90vh',overflowY:'auto'}}>
        {draft ? <fieldset disabled={generatingPricelist} style={{border:0,padding:0,minWidth:0}}>
          <legend><b>Черновик прайса «{draft.name}»</b></legend>
          <p>Цены предложены ИИ. Проверьте их по источникам и исправьте перед сохранением. Коэффициент ×{draft.coefficient}.</p>
          {draft.items.map((item,i)=><div key={i} style={{marginBottom:12}}>
            <b>{item.name}</b> {item.category}
            <div style={{display:'grid',gridTemplateColumns:'1fr 2fr',gap:8}}>
              <label>Ед. изм.<input aria-label={'Единица '+item.name} style={inp} maxLength={50}
                value={item.unit} onChange={e=>changeItem(i,{unit:e.target.value})}/></label>
              <label>Цена, ₽<input aria-label={'Цена '+item.name} style={inp} type="number" min="0" step="any"
                inputMode="decimal" value={item.price ?? ''} onChange={e=>changeItem(i,{price:e.target.value})}/></label>
            </div>
          </div>)}
          {!ready && <p role="status">Укажите единицу и цену больше нуля для каждой позиции.</p>}
          <label><input type="checkbox" disabled={!ready} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
            Проверил единицы и подтвердил цены по источникам</label>
        </fieldset> : <fieldset disabled={generatingPricelist} style={{border:0,padding:0,minWidth:0}}>
        <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'4px'}}>
          <span style={{fontSize:'22px'}}>🤖</span>
          <b style={{color:C.text,fontSize:'15px'}}>Сгенерировать прайс-лист через ИИ</b>
        </div>
        <p style={{color:C.textSec,fontSize:'12px',margin:'0 0 14px'}}>Опишите для каких работ нужен прайс. ИИ подготовит черновик. В справочник он попадёт только после вашей проверки.</p>
        <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'10px'}}>
          <input placeholder='Название прайс-листа' value={generatePricelistForm.name} onChange={e=>setGeneratePricelistForm({...generatePricelistForm,name:e.target.value})} style={{...inp,marginBottom:0}}/>
          <select value={generatePricelistForm.forWho} onChange={e=>setGeneratePricelistForm({...generatePricelistForm,forWho:e.target.value})} style={{...inp,marginBottom:0}}>
            <option value=''>Для кого (необязательно)</option>
            {['Электрики','Сантехники','Каменщики','Отделочники','Кровельщики','Монтажники','Общий'].map(r=><option key={r}>{r}</option>)}
          </select>
        </div>
        <textarea placeholder='Опишите подробнее: какие работы должны быть в прайсе, на какой тип объектов, какие материалы. Например: "Прайс для полного отделочного ремонта квартир и офисов: штукатурка, шпатлёвка, окраска, обои, плитка, ламинат, потолки. Включи демонтажные и подготовительные работы."' rows={6} value={generatePricelistForm.description} onChange={e=>setGeneratePricelistForm({...generatePricelistForm,description:e.target.value})} style={{...inp,marginBottom:'10px',resize:'vertical',fontFamily:'inherit',fontSize:'13px',lineHeight:'1.5'}}/>
        <label style={{color:C.textSec,fontSize:'12px',display:'block',marginBottom:'4px'}}>{'Коэффициент: ×'+generatePricelistForm.coefficient}</label>
        <input type='range' min='0.5' max='3' step='0.1' value={generatePricelistForm.coefficient} onChange={e=>setGeneratePricelistForm({...generatePricelistForm,coefficient:Number(e.target.value)})} style={{width:'100%',marginBottom:'10px',accentColor:C.accent}}/>
        </fieldset>}
        {error && <p role="alert">{error}</p>}
        <div style={{display:'flex',gap:8,justifyContent:'flex-end',flexWrap:'wrap'}}>
          <button type="button" onClick={close} disabled={generatingPricelist} style={btnG}><X size={14}/>Отмена</button>
          <button type="button" disabled={generatingPricelist || (draft ? !ready || !confirmed : !generatePricelistForm.description.trim())}
            onClick={submit} style={btnO}>
            {draft ? (generatingPricelist ? 'Сохранение…' : 'Сохранить прайс') : (generatingPricelist ? 'Подготовка…' : 'Создать черновик')}
          </button>
        </div>
      </div>
    </div>
  );
}
