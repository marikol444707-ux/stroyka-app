import React,{useEffect,useState} from 'react';
import { formatRuDate } from '../../utils/ruDate';
import SupplierContractReviewPanel from '../supplier-payments/SupplierContractReviewPanel';
import {openSupplierContractCheck, SUPPLIER_CONTRACT_CHECK_PLACE} from '../supplier-payments/contractCheckPlace';
import './supplierContractPreparation.css';

export default function SupplierOfferContractPreparation({API,user,companyContext,request,offer}) {
 const companyId=Number(companyContext?.selectedCompanyId || companyContext?.selectedCompany?.companyId);
 const role=companyContext?.selectedCompany?.role || user?.role;
 if(process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED!=='true'
   || companyContext?.loading || companyContext?.mode==='all_companies'
   || companyContext?.selectedCompany?.readOnly || companyContext?.selectedCompany?.active===false
   || !['директор','зам_директора','снабженец','бухгалтер'].includes(role)
   || !Number.isSafeInteger(companyId) || companyId<=0 || companyId!==request.companyId
   || (offer.companyId!=null && offer.companyId!==companyId) || offer.status!=='Утверждено')return null;
 return <Preparation key={`${API}:${user.id}:${role}:${companyId}:${offer.id}`} API={API} userId={user.id} companyId={companyId} offerId={offer.id} role={role}/>;
}
function Preparation(props){
 const {API,companyId,offerId}=props;
 const [open,setOpen]=useState(false),[state,setState]=useState({loading:true}),[reload,setReload]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();let live=true;
  setState({loading:true});
  const get=async suffix=>{
   const response=await fetch(`${API}/supplier-offers/${offerId}${suffix}`,{credentials:'include',cache:'no-store',signal:controller.signal,
    headers:{'X-Company-Id':String(companyId),'X-Company-Mode':'company'}});
   const data=await response.json();
   if(!response.ok)throw new Error('Не удалось загрузить договор.');
   return data;
  };
  (async()=>{
   const history=await get('/contracts?limit=1');
   if(!Array.isArray(history.items))throw new Error('Не удалось загрузить договор.');
   const contract=history.items[0];
   if(contract){
    const parties=await get('/parties');
    if(contract.companyId!==companyId || contract.offerId!==offerId || parties.companyId!==companyId || parties.offerId!==offerId
      || !Number.isSafeInteger(contract.id) || contract.id<=0 || contract.status!=='reviewed')throw new Error('Не удалось подтвердить принадлежность договора.');
    if(live)setState({loading:false,contract,changed:contract.partyVersion!==parties.version});
    return;
   }
   const saved=await get('/saved-contracts');
   const choices=Array.isArray(saved.items)?saved.items:[];
   if(live)setState({loading:false,saved:choices});
  })().catch(error=>{if(live)setState({loading:false,error:error.message});});
  return()=>{live=false;controller.abort();};
 },[API,companyId,offerId,reload]);
 const contract=state.contract;
 const saved=Array.isArray(state.saved)?state.saved:[];
 const accountingRole=['директор','зам_директора','бухгалтер'].includes(props.role||'');
 const attach=async contractId=>{
  setState({loading:true});
  try{
   const response=await fetch(`${API}/supplier-offers/${offerId}/saved-contracts`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json','X-Company-Id':String(companyId),'X-Company-Mode':'company'},body:JSON.stringify({contractId})});
   const data=await response.json();
   if(!response.ok)throw new Error(typeof data.detail==='string'?data.detail:'Не удалось прикрепить договор.');
   setReload(value=>value+1);
  }catch(error){setState({loading:false,error:error.message});}
 };
 return <div className="supplier-contract-preparation" data-contract-binding-workflow="supplier-offer-contract-preparation-v1">
  {!open && <>
   {state.loading && <p role="status">Загружаем договор…</p>}
   {state.error && <><p role="alert">{state.error}</p><button type="button" onClick={()=>setReload(v=>v+1)}>Повторить загрузку</button></>}
   {!state.loading && !state.error && (contract && !state.changed ? <>
    <p role="status">Договор № {contract.snapshot?.number}{contract.snapshot?.date ? ' от '+formatRuDate(contract.snapshot.date) : ''} проверен и подключён. Для следующих счетов он используется автоматически.</p>
    <p>Проверка договора: {SUPPLIER_CONTRACT_CHECK_PLACE}.</p>
    {Number.isSafeInteger(contract.sourceFileId) && contract.sourceFileId>0 && <a href={`${API}/tenant-files/${contract.sourceFileId}/content`} target="_blank" rel="noopener noreferrer">Открыть договор</a>}
    <details><summary>Изменить договор</summary><p>Только если договор заменён или заключено допсоглашение.</p><button type="button" onClick={()=>setOpen(true)}>Открыть договор для изменения</button></details>
   </> : <>
    {state.changed && <p role="status">Стороны сделки изменились. Выберите договор для новых сторон.</p>}
    {saved.length>0 && !state.changed && <div>
     <p role="status">Для этого поставщика уже есть проверенный договор. Его можно прикрепить к КП без новой проверки.</p>
     {saved.map(choice=><button type="button" key={choice.id} onClick={()=>attach(choice.id)}>Прикрепить договор № {choice.number}{choice.date ? ' от '+formatRuDate(choice.date) : ''}</button>)}
    </div>}
    <button type="button" onClick={()=>setOpen(true)}>{state.changed?'Выбрать договор':saved.length?'Проверить другой договор':'Проверить договор'}</button>
    {!state.changed && <p>Проверьте договор здесь или в {SUPPLIER_CONTRACT_CHECK_PLACE}. Для следующих КП и счетов он подставится автоматически, если подходит к сделке.</p>}
    {accountingRole && <button type="button" onClick={openSupplierContractCheck}>Открыть в бухгалтерии</button>}
   </>)}
  </>}
  {open && <SupplierContractReviewPanel {...props} onClose={()=>setOpen(false)} onSaved={()=>{setOpen(false);setReload(v=>v+1);}}/>}
 </div>;
}
