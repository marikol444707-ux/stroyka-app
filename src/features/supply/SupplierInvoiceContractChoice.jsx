import React,{useEffect,useRef,useState} from 'react';
import {readApiJson,SERVER_REJECTED_MESSAGE} from '../../api';
import {formatRuDate} from '../../utils/ruDate';
import {SUPPLIER_CONTRACT_CHECK_PLACE} from '../supplier-payments/contractCheckPlace';
export default function SupplierInvoiceContractChoice(props){
 if(process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED!=='true')return null;
 if(props.offerId)return <Choice key={`${props.API}:${props.userId}:${props.companyId}:${props.offerId}`} {...props}/>;
 if(props.supplierId)return <ManualChoice key={`${props.API}:${props.userId}:${props.companyId}:${props.supplierId}`} {...props}/>;
 return null;
}
function Choice({API,offerId,companyId,onChange,disabled}){
 const [state,setState]=useState({loading:true}),[reload,setReload]=useState(0);
 const changed=useRef(onChange);changed.current=onChange;
 useEffect(()=>{
  const controller=new AbortController();let live=true;
  changed.current(null);setState({loading:true});
  const get=async path=>{
   const response=await fetch(`${API}/supplier-offers/${offerId}${path}`,{credentials:'include',cache:'no-store',signal:controller.signal});
   const data=await readApiJson(response);
   if(!response.ok)throw new Error(typeof data.detail==='string'?data.detail:'Не удалось загрузить договор.');
   return data;
  };
  const post=async(path,body)=>{
   const response=await fetch(`${API}/supplier-offers/${offerId}${path}`,{method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:controller.signal});
   const data=await readApiJson(response);
   if(!response.ok)throw new Error(typeof data.detail==='string'?data.detail:'Не удалось привязать договор.');
   return data;
  };
  Promise.all([get('/contracts?limit=1'),get('/parties')]).then(async([history,parties])=>{
   if(!live)return;
   if(parties.companyId!==companyId || parties.offerId!==offerId)throw new Error('Стороны относятся к другой сделке.');
   let contract=history.items?.[0];
   let autoSelected=false;
   if(!contract){
    const saved=await get('/saved-contracts');
    const choices=Array.isArray(saved.items)?saved.items:[];
    if(choices.length===1){
     await post('/saved-contracts',{contractId:choices[0].id});
     contract=(await get('/contracts?limit=1')).items?.[0];
     autoSelected=true;
    }else if(choices.length>1){
     setState({loading:false,choices,parties});
     return;
    }
   }
   if(!contract){setState({loading:false,error:'Договор ещё не проверен. Попросите заказчика проверить и сохранить его: '+SUPPLIER_CONTRACT_CHECK_PLACE+'.'});return;}
   if(contract.companyId!==companyId || contract.offerId!==offerId || !Number.isSafeInteger(contract.id) || contract.id<=0 || contract.status!=='reviewed')throw new Error('Версия договора не подтверждена для этой сделки.');
   if(contract.partyVersion!==parties.version)throw new Error('Стороны изменились. Заказчику нужно проверить новую версию договора.');
   setState({loading:false,contract,autoSelected});
   changed.current(contract.id);
  }).catch(error=>{if(live)setState({loading:false,error:error.message||SERVER_REJECTED_MESSAGE});});
  return()=>{live=false;controller.abort();};
 },[API,companyId,offerId,reload]);
 const contract=state.contract;
 return <fieldset data-contract-binding-workflow="supplier-invoice-contract-choice-v1" disabled={disabled || state.loading} style={{minWidth:0,margin:'12px 0'}}>
  <legend>Договор для счёта</legend>
  {state.loading && <p role="status">Загрузка проверенной версии…</p>}
  {state.error && <p role="alert">{state.error}</p>}
  {Array.isArray(state.choices)&&state.choices.length>1&&<div>
   <p>Есть проверенные договоры с этой фирмой. Выберите один для счёта.</p>
   {state.choices.map(choice=><button type="button" key={choice.id} onClick={async()=>{
    setState({loading:true});
    try{
     const response=await fetch(`${API}/supplier-offers/${offerId}/saved-contracts`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({contractId:choice.id})});
     const data=await readApiJson(response);
     if(!response.ok)throw new Error(typeof data.detail==='string'?data.detail:'Не удалось привязать договор.');
     setReload(value=>value+1);
    }catch(error){setState({loading:false,error:error.message||SERVER_REJECTED_MESSAGE});}
   }}>Договор № {choice.number}</button>)}
  </div>}
  {contract && <>
   <p>№ {contract.snapshot?.number} от {formatRuDate(contract.snapshot?.date)}, версия {contract.version}</p>
   <p>Покупатель: {contract.snapshot?.buyer?.fullName}.{!(contract.snapshot?.buyer?.companyId && contract.snapshot.buyer.companyId===contract.snapshot?.payer?.companyId)&&` Плательщик: ${contract.snapshot?.payer?.fullName}.`}</p>
   {Number.isSafeInteger(contract.sourceFileId)&&<p><a href={`${API}/tenant-files/${contract.sourceFileId}/content`} target="_blank" rel="noopener noreferrer">Основной договор</a></p>}
   {contract.snapshot?.addenda?.map(a=>Number.isSafeInteger(a.sourceFileId)&&<p key={a.sourceFileId}><a href={`${API}/tenant-files/${a.sourceFileId}/content`} target="_blank" rel="noopener noreferrer">Допсоглашение № {a.number}</a></p>)}
   <p>{state.autoSelected ? 'Договор выбран автоматически.' : 'Договор подключён.'}</p>
  </>}
  <button type="button" onClick={()=>{changed.current(null);setState({loading:true});setReload(v=>v+1);}}>Обновить договор</button>
 </fieldset>;
}
function ManualChoice({API,companyId,supplierId,onChange,onStatus,disabled}){
 const [state,setState]=useState({loading:true}),[reload,setReload]=useState(0);
 const changed=useRef(onChange);changed.current=onChange;
 const status=useRef(onStatus);status.current=onStatus;
 useEffect(()=>{
  const controller=new AbortController();let live=true;
  changed.current(null);status.current?.({loading:true,count:0,error:''});setState({loading:true});
  const headers={'X-Company-Id':String(companyId),'X-Company-Mode':'company'};
  fetch(`${API}/supplier-invoices/contract-choices?supplierId=${supplierId}`,{credentials:'include',cache:'no-store',headers,signal:controller.signal})
   .then(async response=>{
    const data=await readApiJson(response);
    if(!response.ok)throw new Error(typeof data.detail==='string'?data.detail:'Не удалось загрузить договор.');
    return data;
   }).then(data=>{
    if(!live)return;
    if(data.companyId!==companyId || data.supplierId!==supplierId)throw new Error('Договоры относятся к другому поставщику.');
    const choices=Array.isArray(data.items)?data.items:[];
    if(choices.length===1){
     const contract=choices[0];
     if(contract.companyId!==companyId || contract.supplierId!==supplierId || contract.status!=='reviewed' || !Number.isSafeInteger(contract.id) || contract.id<=0)throw new Error('Версия договора не подтверждена для этого поставщика.');
     setState({loading:false,contract,autoSelected:true,count:1});
     changed.current(contract.id);
     status.current?.({loading:false,count:1,error:''});
     return;
    }
    if(choices.length>1){
     setState({loading:false,choices,count:choices.length});
     status.current?.({loading:false,count:choices.length,error:''});
     return;
    }
    setState({loading:false,count:0});
    status.current?.({loading:false,count:0,error:''});
   }).catch(error=>{
    if(!live)return;
    const message=error.message||SERVER_REJECTED_MESSAGE;
    setState({loading:false,error:message,count:0});
    status.current?.({loading:false,count:0,error:message});
   });
  return()=>{live=false;controller.abort();};
 },[API,companyId,supplierId,reload]);
 const choose=contract=>{
  if(contract.companyId!==companyId || contract.supplierId!==supplierId || contract.status!=='reviewed'){
   setState({loading:false,error:'Версия договора не подтверждена для этого поставщика.',choices:state.choices,count:state.count});
   changed.current(null);
   return;
  }
  setState({loading:false,contract,autoSelected:false,count:state.count,choices:state.choices});
  changed.current(contract.id);
  status.current?.({loading:false,count:state.count,error:''});
 };
 const contract=state.contract;
 return <fieldset data-contract-binding-workflow="manual-supplier-invoice-contract-choice-v1" disabled={disabled || state.loading} style={{minWidth:0,margin:'12px 0'}}>
  <legend>Договор для счёта</legend>
  {state.loading && <p role="status">Загрузка проверенной версии…</p>}
  {state.error && <p role="alert">{state.error}</p>}
  {!state.loading && !state.error && state.count===0 && <p>Проверенных договоров у этого поставщика нет. Счёт можно сохранить без договора.</p>}
  {Array.isArray(state.choices)&&state.choices.length>1&&!contract&&<div>
   <p>Есть проверенные договоры с этой фирмой. Выберите один для счёта.</p>
   {state.choices.map(choice=><button type="button" key={choice.id} onClick={()=>choose(choice)}>Договор № {choice.number || choice.snapshot?.number}</button>)}
  </div>}
  {contract && <>
   <p>№ {contract.snapshot?.number} от {formatRuDate(contract.snapshot?.date)}, версия {contract.version}</p>
   <p>Покупатель: {contract.snapshot?.buyer?.fullName}.{!(contract.snapshot?.buyer?.companyId && contract.snapshot.buyer.companyId===contract.snapshot?.payer?.companyId)&&` Плательщик: ${contract.snapshot?.payer?.fullName}.`}</p>
   {contract.snapshot?.paymentTerms && <p>Условия оплаты: {contract.snapshot.paymentTerms}</p>}
   {Number.isSafeInteger(contract.sourceFileId)&&<p><a href={`${API}/tenant-files/${contract.sourceFileId}/content`} target="_blank" rel="noopener noreferrer">Основной договор</a></p>}
   <p>{state.autoSelected ? 'Договор выбран автоматически.' : 'Договор подключён.'}</p>
  </>}
  <button type="button" onClick={()=>{changed.current(null);setState({loading:true});setReload(v=>v+1);}}>Обновить договор</button>
 </fieldset>;
}
