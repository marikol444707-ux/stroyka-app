import React from 'react';
import { defaultResponseDeadline } from '../features/supply/supplierDeadlines';
import { Check, X } from 'lucide-react';

export default function RequestKpModal({
  showRequestKpModal,
  setShowRequestKpModal,
  C,
  card,
  btnG,
  btnO,
  badge,
  supplyRequests,
  parseSupplyItems,
  renderSupplyRequestOrigin,
  requestKpLoading,
  suggestedSuppliers,
  selectedSupplierIds,
  setSelectedSupplierIds,
  sendKpRequest,
}) {
  const [responseDueAt,setResponseDueAt]=React.useState('');
  const [supplierItems,setSupplierItems]=React.useState({});
  const [consent,setConsent]=React.useState(null);
  const origin=suggestedSuppliers?.marketingSource;
  const track=!!origin && origin.requestId===showRequestKpModal && selectedSupplierIds.includes(origin.supplierId);
  const [sending,setSending]=React.useState(false);
  const [sendError,setSendError]=React.useState('');
  const [allowGuestQuote, setAllowGuestQuote] = React.useState(false);
  React.useEffect(()=>{if(showRequestKpModal) {setConsent(null);setResponseDueAt(defaultResponseDeadline());setSupplierItems({});setSendError('');setAllowGuestQuote(false);}},[showRequestKpModal]);
  const validDeadline=Boolean(responseDueAt) && Date.parse(responseDueAt+':00+03:00')>Date.now();
  const suggestedSupplierGroups = React.useMemo(
    () => suggestedSuppliers?.suppliers || [],
    [suggestedSuppliers]
  );
  React.useEffect(() => {
    if (!showRequestKpModal) return;
    setSelectedSupplierIds(prev => {
      const prevIds = new Set((prev || []).map(String));
      const next = suggestedSupplierGroups
        .filter(supplier => !supplier.alreadyRequested && prevIds.has(String(supplier.id)))
        .map(supplier => supplier.id);
      const same = next.length === (prev || []).length && next.every((id, index) => String(id) === String(prev[index]));
      return same ? prev : next;
    });
  }, [showRequestKpModal, suggestedSupplierGroups, setSelectedSupplierIds]);

  if (!showRequestKpModal) return null;

  const req = supplyRequests.find(r=>r.id===showRequestKpModal);
  const category = String(suggestedSuppliers?.category || '').trim();
  const matching = category && suggestedSuppliers?.requestId === req?.id
    ? suggestedSupplierGroups.filter(s => !s.alreadyRequested &&
      String(s.category || '').trim().toLowerCase() === category.toLowerCase()).map(s=>s.id) : [];
  const items = req ? parseSupplyItems(req) : [];
  const selectedPositions = id => supplierItems[id] ?? items.map((_,index)=>index);
  const validPositions = selectedSupplierIds.every(id =>
    suggestedSupplierGroups.some(s => String(s.id) === String(id) && !s.alreadyRequested)
      && selectedPositions(id).length > 0
  );

  async function sendRequest() {
    setSending(true);
    setSendError('');
    const positions = Object.fromEntries(selectedSupplierIds.map(id => [id, selectedPositions(id)]));
    const deadline = responseDueAt + ':00+03:00';
    const source = track && consent === origin ? origin : undefined;
    try {
      const result = allowGuestQuote
        ? await sendKpRequest(deadline, positions, source, true)
        : await sendKpRequest(deadline, positions, ...(source ? [source] : []));
      if (result?.error) setSendError(result.error);
    } catch {
      setSendError('Не удалось отправить запрос. Проверьте соединение и повторите.');
    } finally {
      setSending(false);
    }
  }

  const renderTitleMeta = () => {
    if (!req) return null;
    if (items.length<=1) {
      const it = items[0]||{materialName:req.materialName,quantity:req.quantity,unit:req.unit};
      return (<><p style={{color:C.textSec,margin:'2px 0 0',fontSize:'12px'}}>{it.materialName+' · '+it.quantity+' '+it.unit+' · 🏗 '+(req.project||'')}</p>{renderSupplyRequestOrigin(req,{compact:true})}</>);
    }
    return (
      <div style={{margin:'4px 0 0'}}>
        <p style={{color:C.textSec,margin:'0 0 4px',fontSize:'12px'}}>📋 Заявка из {items.length} позиций · 🏗 {req.project||''}. Выберите материалы для каждого поставщика.</p>
        <ol style={{margin:0,paddingLeft:'18px',color:C.textSec,fontSize:'11px'}}>
          {items.slice(0,5).map((it,i)=><li key={i}>{it.materialName} <span>— {it.quantity} {it.unit}</span></li>)}
          {items.length>5 && <li style={{listStyle:'none',fontStyle:'italic'}}>...и ещё {items.length-5}</li>}
        </ol>
        {renderSupplyRequestOrigin(req,{compact:true})}
      </div>
    );
  };

  return (
    <div onClick={()=>setShowRequestKpModal(null)} style={{position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.55)',zIndex:1700,display:'flex',alignItems:'center',justifyContent:'center',boxSizing:'border-box',paddingTop:'max(20px, var(--safe-top))',paddingRight:'max(20px, var(--safe-right))',paddingBottom:'max(20px, var(--safe-bottom))',paddingLeft:'max(20px, var(--safe-left))'}}>
      <div onClick={e=>e.stopPropagation()} style={{...card,padding:'20px',width:'min(640px,100%)',maxHeight:'85vh',overflowY:'auto'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'14px'}}>
          <div>
            <b style={{color:C.text,fontSize:'16px',display:'block'}}>📨 Запросить КП у поставщиков</b>
            {renderTitleMeta()}
          </div>
          <button  title="Закрыть" aria-label="Закрыть" onClick={()=>setShowRequestKpModal(null)} style={{...btnG,padding:'4px 8px'}}><X size={14}/></button>
        </div>
        {requestKpLoading && <p style={{color:C.textMuted,padding:'20px',textAlign:'center',fontSize:'13px'}}>Загружаем поставщиков компании…</p>}
        {!requestKpLoading && suggestedSuppliers && suggestedSuppliers.error && (
          <p style={{color:C.danger,padding:'20px',textAlign:'center',fontSize:'13px'}}>❌ {suggestedSuppliers.error}</p>
        )}
        {!requestKpLoading && suggestedSuppliers && !suggestedSuppliers.error && (<>
          <div style={{padding:'10px 12px',backgroundColor:C.infoLight,border:'1.5px solid '+C.infoBorder,borderRadius:'8px',marginBottom:'12px',fontSize:'12px',color:C.text}}>
            В списке поставщиков: {suggestedSupplierGroups.length}. Отметьте адресатов запроса. Рейтинг и история поставок не подтверждают наличие нужного материала.
          </div>
          {matching.length > 0 && <button type="button" disabled={sending}
            style={{...btnG,minHeight:44,marginBottom:12}} onClick={()=>setSelectedSupplierIds(matching)}>
            Выбрать всех из категории «{category}» ({matching.length})
          </button>}
          <label style={{display:'block',marginBottom:12,color:C.text,fontSize:13}}>Ответить на КП до (МСК)
            <input type="datetime-local" aria-label="Ответить на КП до (МСК)" value={responseDueAt} onChange={event=>setResponseDueAt(event.target.value)} style={{display:'block',maxWidth:'100%',padding:8,marginTop:6}}/>
          </label>
          <p style={{fontSize:12,color:C.textSec}}>По умолчанию — следующий будний день в это же время. Праздники не учитываются. Срок применяется только к новым запросам КП.</p>
          <label style={{display:'flex',gap:8,marginBottom:12,color:C.text,fontSize:13}}>
            <input type="checkbox" checked={allowGuestQuote} disabled={sending}
              onChange={event => setAllowGuestQuote(event.target.checked)} />
            Разрешить выбранным поставщикам ответить по email без аккаунта
          </label>
          {!validDeadline && <p role="alert" style={{color:C.danger}}>Укажите дату и время в будущем.</p>}
          {suggestedSupplierGroups.length===0 && (
            <div style={{padding:'30px',textAlign:'center',color:C.textMuted,fontSize:'13px'}}>
              Нет доступных поставщиков для запроса КП.<br/>Проверьте статус основной карточки в разделе «Снабжение → Поставщики».
            </div>
          )}
          {suggestedSupplierGroups.map(s=>{
            const checked = selectedSupplierIds.includes(s.id);
            return (
              <div key={s.id} style={{padding:'10px 12px',marginBottom:'6px',borderRadius:'8px',backgroundColor:checked?C.successLight:C.bg,border:'1.5px solid '+(checked?C.successBorder:C.border),opacity:s.alreadyRequested?0.5:1}}>
                <label style={{display:'flex',alignItems:'center',gap:'10px',minHeight:44,cursor:s.alreadyRequested?'default':'pointer'}}>
                  <input type='checkbox' aria-label={s.name} checked={checked} onChange={()=>{
                    if (s.alreadyRequested) return;
                    setSelectedSupplierIds(prev=>checked?prev.filter(x=>x!==s.id):[...prev,s.id]);
                  }} disabled={s.alreadyRequested} style={{accentColor:C.accent}}/>
                  <div>
                    <div style={{display:'flex',alignItems:'center',gap:'6px'}}>
                      <b style={{color:C.text,fontSize:'13px'}}>{s.name}</b>
                      {s.alreadyRequested && <span style={badge(C.textMuted,C.bg,C.border)}>уже запросили</span>}
                    </div>
                    <p style={{color:C.textSec,margin:'2px 0',fontSize:'11px'}}>{(s.category||'')+(s.specialization?' · '+s.specialization:'')+(s.phone?' · '+s.phone:'')}</p>
                    <p style={{color:C.textMuted,margin:0,fontSize:'10px'}}>⭐ {s.rating ?? 'нет'} · 📦 успешных поставок: {s.deliveriesCount ?? 0}</p>
                  </div>
                </label>
                {checked && !s.alreadyRequested && <fieldset disabled={sending} style={{marginTop:8,border:0,padding:0}}>
                  <legend>Позиции для {s.name}</legend>
                  {items.map((item,index)=><label key={index} style={{display:'flex',gap:8,marginTop:6,color:C.text,fontSize:12}}>
                    <input type="checkbox" aria-label={`${s.name}: ${item.materialName}`} checked={selectedPositions(s.id).includes(index)} onChange={()=>setSupplierItems(prev=>({...prev,[s.id]:selectedPositions(s.id).includes(index)?selectedPositions(s.id).filter(p=>p!==index):[...selectedPositions(s.id),index].sort((a,b)=>a-b)}))}/>
                    {item.materialName} · {item.quantity} {item.unit}
                  </label>)}
                </fieldset>}
              </div>
            );
          })}
          {track && <label style={{display:'block',marginTop:12,color:C.text}}>
            <input type="checkbox" checked={consent===origin}
              onChange={e=>setConsent(e.target.checked?origin:null)}/>
            Учесть запрос поставщику «{origin.name}» в статистике объявления. Площадка свяжет запрос и ответ с показом.
            Без отметки КП отправится обычным способом.
          </label>}
          <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px',marginTop:'14px',justifyContent:'flex-end'}}>
            <button onClick={()=>setShowRequestKpModal(null)} style={btnG}><X size={14}/>Отмена</button>
            <button onClick={sendRequest} disabled={sending || selectedSupplierIds.length===0 || !validDeadline || !validPositions} style={{...btnO,opacity:selectedSupplierIds.length===0?0.5:1}}>
              <Check size={14}/>Отправить ({selectedSupplierIds.length})
            </button>
          </div>
          {sendError && <p role="alert" style={{color:C.danger}}>{sendError}</p>}
          {!validPositions && <p role="alert" style={{color:C.danger}}>Выберите хотя бы одну позицию для каждого поставщика.</p>}
        </>)}
      </div>
    </div>
  );
}
