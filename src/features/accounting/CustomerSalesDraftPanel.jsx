import React from 'react';
import {API} from '../../api';
import {statementToday} from '../../utils/print/signedStatements';
import {bookRates,rateLabel} from '../../utils/print/vatBook';
import {paymentLabel} from '../../utils/paymentMoney';
import {buildCustomerSaleDraft,calculateSaleLines,newSaleLine,saleProfileReady,saleTypes,validateSaleDraft} from '../../utils/print/customerSalesDraft';

const field={display:'block',width:'100%',minWidth:0,boxSizing:'border-box',padding:8,marginTop:4};
const grid={display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(150px,100%),1fr))',gap:10};
function Draft({companyId,project,card,button,showPreview,onClose}) {
  const [type,setType]=React.useState('invoice');
  const [draft,setDraft]=React.useState(()=>({
    number:'',date:statementToday(),customer:typeof project.client==='string'?project.client:'',
    customerInn:'',customerKpp:'',customerAddress:'',
    basis:project.contractNumber||'',from:'',to:'',lines:[newSaleLine()],
    shipperMode:'',shipperName:'',shipperAddress:'',consigneeMode:'',consigneeName:'',consigneeAddress:'',
    buyerBank:'',division:'',transportNumber:'',transportDate:'',
    updStatus:'',updKind:'',updScopeConfirmed:false,transferDate:'',acceptDate:'',
    updAdvanceMode:'',updPaymentRefs:'',updAdvanceRefs:'',updGovernmentId:'',
    updOgrnip:'',updOgrnipDate:'',transferPosition:'',transferPerson:'',updTransport:'',
    updNotes:'',updSellerResponsible:'',updBuyerResponsible:'',
  }));
  const [profile,setProfile]=React.useState(null);
  const [error,setError]=React.useState(false);
  const [attempt,setAttempt]=React.useState(0);
  React.useEffect(()=>{
    const controller=new AbortController();
    setProfile(null);
    setError(false);
    async function loadProfile() {
      try {
        const response=await fetch(API+'/company-requisites',{
          headers:{'X-Company-Mode':'company','X-Company-Id':String(companyId)},
          signal:controller.signal,cache:'no-store',
        });
        if(!response.ok) throw new Error('profile');
        const result=await response.json();
        if(controller.signal.aborted) return;
        if(Number(result?.companyId)!==Number(companyId)) throw new Error('scope');
        setProfile(result);
        if(/^\d{15}$/.test(String(result.ogrn||''))) setDraft(previous=>previous.updOgrnip?previous:{...previous,updOgrnip:String(result.ogrn)});
      } catch {
        if(!controller.signal.aborted) setError(true);
      }
    }
    loadProfile();
    return ()=>controller.abort();
  },[companyId,attempt]);
  const input={type,profile,companyId,project,draft};
  const torg=type==='torg12';
  const upd=type==='upd';
  const netPrice=torg||upd;
  const goods=torg||(upd&&['goods','mixed'].includes(draft.updKind));
  const calc=calculateSaleLines(draft.lines,type);
  const valid=validateSaleDraft(input);
  const change=(key,value)=>setDraft(previous=>({...previous,[key]:value}));
  const changeType=next=>{
    // A price inclusive of tax is not a net shipping price and vice versa.
    const nextNet=next==='torg12'||next==='upd';
    if(nextNet!==netPrice||next==='upd') setDraft(previous=>({...previous,
      lines:previous.lines.map(line=>({...line,price:nextNet!==netPrice?'':line.price,
        rate:next==='upd'&&line.rate==='20'?'':line.rate})),
      ...(next==='upd'?{updScopeConfirmed:false}:{})}));
    setType(next);
  };
  const changeLine=(index,key,value)=>setDraft(previous=>({...previous,
    lines:previous.lines.map((line,i)=>i===index?{...line,[key]:value}:line)}));
  const preview=()=>{
    if(valid) showPreview(buildCustomerSaleDraft(input),saleTypes[type]+' · черновик');
  };
  return <section aria-label="Черновик расчётного документа" style={{...card,marginTop:12,padding:12,border:'1px solid #94a3b8',borderRadius:8}}>
    <h3 style={{fontSize:15,marginTop:0}}>Документ заказчику</h3>
    <p>Печатный черновик по объекту «{project.name}». Проверьте условия договора и суммы. Счёт, акт, ТОРГ-12 или УПД. Предпросмотр не создаёт платёж, задолженность, отгрузку, приёмку или запись реестра.</p>
    {error?<p role="alert">Не удалось загрузить реквизиты выбранной компании. <button type="button" style={button} onClick={()=>setAttempt(n=>n+1)}>Повторить</button></p>:
      !profile?<p role="status">Загружаем реквизиты компании…</p>:
      <p>Организация: {profile.fullName||profile.shortName||'не указана'} · ИНН {profile.inn||'не указан'}</p>}
    <label>Документ<select aria-label="Вид расчётного документа" value={type} onChange={event=>changeType(event.target.value)} style={field}>
      {Object.entries(saleTypes).map(([key,title])=><option key={key} value={key}>{title}</option>)}
    </select></label>
    {profile&&!saleProfileReady(profile,companyId,type)&&<p role="alert">Заполните наименование, ИНН и юридический адрес в настройках компании{type==='invoice'?' и банковские реквизиты для оплаты':''}.</p>}
    <div style={{...grid,marginTop:10}}>
      {[
        ['number','Номер документа'],['date','Дата документа','date'],['customer',(torg||upd)?'Покупатель':'Заказчик'],
        ['customerInn',(torg||upd)?'ИНН покупателя':'ИНН заказчика'],['customerKpp',(torg||upd)?'КПП покупателя (при наличии)':'КПП заказчика (при наличии)'],
        ['customerAddress',(torg||upd)?'Адрес покупателя':'Адрес заказчика'],['basis','Основание (договор, заказ)'],
        ...(torg?[['buyerBank','Банковские реквизиты покупателя (при наличии)'],['division','Структурное подразделение (при наличии)'],['transportNumber','№ транспортной накладной (при наличии)'],['transportDate','Дата транспортной накладной','date']]:[]),
        ...(type==='act'?[['from','Начало периода','date'],['to','Окончание периода','date']]:[]),
      ].map(([key,label,kind='text'])=><label key={key}>{label}<input type={kind} maxLength={300} style={field}
        value={draft[key]} onChange={event=>change(key,event.target.value)}/></label>)}
    </div>
    {upd&&<section aria-label="Реквизиты УПД" style={{marginTop:12}}>
      <h4>УПД · условия документа</h4>
      <p>Форма для внутренних операций в рублях с 01.04.2026. Импорт, экспорт, акцизы, прослеживаемые товары, валютные операции и исправительные документы пока не поддерживаются.</p>
      <label style={{display:'flex',gap:8,alignItems:'flex-start'}}>
        <input type="checkbox" checked={draft.updScopeConfirmed} onChange={event=>change('updScopeConfirmed',event.target.checked)}/>
        Подтверждаю, что операция подходит под условия черновика
      </label>
      <div style={grid}>
        <label>Статус УПД<select style={field} value={draft.updStatus} onChange={event=>change('updStatus',event.target.value)}>
          <option value="">Выберите</option><option value="1">1 · счёт-фактура и передаточный документ</option>
          <option value="2">2 · только передаточный документ</option>
        </select></label>
        <label>Вид передачи<select style={field} value={draft.updKind} onChange={event=>change('updKind',event.target.value)}>
          <option value="">Выберите</option><option value="goods">Товары</option><option value="services">Работы / услуги</option>
          <option value="mixed">Товары и работы / услуги</option>
        </select></label>
        {[
          ['transferDate','Дата передачи','date'],['acceptDate','Дата приёмки (если известна)','date'],
          ['transferPosition','Должность передающего'],['transferPerson','Ф.И.О. передающего'],
          ['updTransport','Данные о транспортировке (при наличии)'],['updNotes','Иные сведения о передаче (при наличии)'],
          ['updSellerResponsible','Ответственный за оформление у продавца'],['updBuyerResponsible','Ответственный за оформление у покупателя'],
        ].map(([key,label,kind='text'])=><label key={key}>{label}<input type={kind} maxLength={300} style={field}
          value={draft[key]} onChange={event=>change(key,event.target.value)}/></label>)}
      </div>
      {draft.updStatus==='1'&&<div style={{...grid,marginTop:10}}>
        <label>Отгрузка в счёт аванса<select style={field} value={draft.updAdvanceMode} onChange={event=>change('updAdvanceMode',event.target.value)}>
          <option value="">Выберите</option><option value="none">Нет</option><option value="yes">Да, имеется авансовый счёт-фактура</option>
        </select></label>
        {draft.updAdvanceMode==='yes'&&<>
          <label>Платёжные документы (№ и даты, строка 5)<textarea style={field} maxLength={1500} value={draft.updPaymentRefs} onChange={event=>change('updPaymentRefs',event.target.value)}/></label>
          <label>Авансовые счета-фактуры (№, даты и последние исправления, строка 5б)<textarea style={field} maxLength={1500} value={draft.updAdvanceRefs} onChange={event=>change('updAdvanceRefs',event.target.value)}/></label>
        </>}
        <label>Идентификатор госконтракта (при наличии)<input style={field} maxLength={100} value={draft.updGovernmentId} onChange={event=>change('updGovernmentId',event.target.value)}/></label>
        {String(profile?.inn||'').length===12&&<>
          <label>ОГРНИП продавца<input style={field} maxLength={15} inputMode="numeric" value={draft.updOgrnip} onChange={event=>change('updOgrnip',event.target.value)}/></label>
          <label>Дата присвоения ОГРНИП<input type="date" style={field} value={draft.updOgrnipDate} onChange={event=>change('updOgrnipDate',event.target.value)}/></label>
        </>}
      </div>}
      {!valid&&<p>Для предпросмотра заполните статус, условия, дату передачи, передающего и позиции с ОКЕИ. Для статуса 1 также проверьте КПП организаций и авансовые реквизиты.</p>}
    </section>}
    {goods&&<section aria-label="Стороны отгрузки" style={{marginTop:12}}>
      <h4>Стороны отгрузки</h4>
      <p>Плательщик — покупатель. Грузополучателя и адрес доставки можно указать отдельно.</p>
      <div style={grid}>
        {[['shipper','Грузоотправитель','seller','Как поставщик'],['consignee','Грузополучатель','buyer','Как покупатель']].map(([key,title,same,sameTitle])=><div key={key} style={{minWidth:0}}>
          <label>{title}<select style={field} value={draft[key+'Mode']} onChange={event=>change(key+'Mode',event.target.value)}>
            <option value="">Выберите</option><option value={same}>{sameTitle}</option><option value="other">Другая организация</option>
          </select></label>
          {draft[key+'Mode']==='other'&&<>
            <label>{title}: наименование<input style={field} maxLength={300} value={draft[key+'Name']} onChange={event=>change(key+'Name',event.target.value)}/></label>
            <label>{title}: адрес и реквизиты<input style={field} maxLength={500} value={draft[key+'Address']} onChange={event=>change(key+'Address',event.target.value)}/></label>
          </>}
        </div>)}
      </div>
    </section>}
    <h4>Позиции</h4>
    <p>{netPrice?'Для накладной или УПД вводите цену без НДС. При смене вида цены заполните цены заново.':'Цена за единицу уже включает НДС.'} Укажите ставку для каждой строки, в том числе «Без НДС».</p>
    {draft.lines.map((line,i)=><fieldset key={i} style={{padding:8,minWidth:0,border:'1px solid #94a3b8',margin:'0 0 8px',borderRadius:6}}>
      <legend>Позиция {i+1}</legend>
      <div style={grid}>
        {[['name','Наименование'],['unit','Ед. изм.'],['quantity','Количество'],['price',netPrice?'Цена за единицу без НДС, ₽':'Цена за единицу с НДС, ₽'],
          ...(torg?[['code','Код товара'],['okei','Код ОКЕИ'],['packaging','Вид упаковки'],['perPack','Количество в одном месте'],
            ['packs','Количество мест'],['grossWeight','Масса брутто']]:upd?[['code','Внутренний код (при наличии)'],['okei','Код ОКЕИ']]:[])].map(([key,label])=>
          <label key={key}>{label}<input aria-label={label+' '+(i+1)} style={field} maxLength={300}
            inputMode={key==='packs'||key==='okei'?'numeric':['quantity','price','perPack','grossWeight'].includes(key)?'decimal':undefined} value={line[key]}
            onChange={event=>changeLine(i,key,event.target.value)}/></label>)}
        <label>Ставка НДС<select aria-label={'Ставка НДС '+(i+1)} style={field} value={line.rate}
          onChange={event=>changeLine(i,'rate',event.target.value)}>
          <option value="">Выберите</option>{bookRates.filter(rate=>!upd||rate!=='20').map(rate=><option value={rate} key={rate}>{rateLabel(rate)}</option>)}
        </select></label>
      </div>
      <button type="button" style={{...button,marginTop:8}} disabled={draft.lines.length===1}
        onClick={()=>change('lines',draft.lines.filter((_,index)=>index!==i))}>Удалить позицию {i+1}</button>
    </fieldset>)}
    <button type="button" style={button} disabled={draft.lines.length>=100}
      onClick={()=>change('lines',[...draft.lines,newSaleLine()])}>Добавить позицию</button>
    {calc?<p role="status">Без НДС: {paymentLabel(calc.net)} ₽ · НДС: {paymentLabel(calc.tax)} ₽ · Всего: {paymentLabel(calc.gross)} ₽</p>:
      <p>Заполните все позиции, укажите положительное количество и цену и выберите ставку НДС.{torg?' Проверьте коды ОКЕИ и упаковочные данные, если они указаны.':upd?' Для УПД укажите код ОКЕИ.':''}</p>}
    <div style={{display:'flex',flexWrap:'wrap',gap:8,marginTop:10}}>
      <button type="button" style={button} disabled={!valid} onClick={preview}>Предпросмотр документа заказчику</button>
      <button type="button" style={button} onClick={onClose}>Закрыть черновик</button>
    </div>
  </section>;
}

export default function CustomerSalesDraftPanel(props) {
  const {project,companyId,card,button}=props;
  const [open,setOpen]=React.useState(false);
  const owner=Number(project?.companyId??project?.company_id);
  if(!Number.isSafeInteger(owner)||owner<=0||owner!==Number(companyId)) return null;
  return <div style={{...card,marginBottom:8,padding:12}}>
    <button type="button" style={button} onClick={()=>setOpen(!open)} aria-expanded={open}>
      Счёт / акт / накладная заказчику
    </button>
    {open&&<Draft {...props} onClose={()=>setOpen(false)}/>}
  </div>;
}
