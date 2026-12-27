import MaxDeliveryReview from '../features/settings/MaxDeliveryReview';
import CompanyDocumentArchive from '../features/counterparty-documents/CompanyDocumentArchive';
import React, { useEffect, useRef, useState } from 'react';
import { Check, Eye, FileText, Plus, Trash2, Upload, X } from 'lucide-react';
import SettingsTabsNav, {settingsTabsFor} from './SettingsTabsNav';
import SitePricingSettingsPanel from './SitePricingSettingsPanel';
import { createCompanyDocumentForm } from '../features/settings/settingsInitialForms';
import ClientContractsReadOnlyPanel from '../features/client-account/ClientContractsReadOnlyPanel';
import CompanyDataExportCard from '../features/settings/CompanyDataExportCard';
import CompanyAiSettings from './CompanyAiSettings';
import CompanyCardUpload from '../features/requisites/CompanyCardUpload';
import { applyRecognizedForm, companyFormFromRecognition } from '../features/requisites/applyRecognizedForm';

const COMPANY_DOC_TYPES = ['Устав','ОГРН','ИНН','Выписка ЕГРЮЛ','Лицензия СРО','Доверенность','Прочее'];

export default function SettingsPage({
  API,
  C,
  btnB,
  btnG,
  btnO,
  btnR,
  card,
  companyDocuments,
  selectedCompanyId,
  companyReqForm,
  companyRequisites,
  inp,
  loadAll,
  newCompanyDoc,
  saveCompanyRequisites,
  setCompanyReqForm,
  setCompanyRequisites,
  setNewCompanyDoc,
  setShowForm,
  setShowPhotoModal,
  settingsTab,
  setSettingsTab,
  showForm,
  uploadPhoto,
  user,
}) {
  const companyId = Number(selectedCompanyId) || null;
  const scopeRef = useRef(companyId);
  scopeRef.current = companyId;
  const [documentError, setDocumentError] = useState('');
  const [documentBusy, setDocumentBusy] = useState(false);
  const visibleDocuments = companyId ? companyDocuments.filter(doc => Number(doc.companyId) === companyId) : [];
  useEffect(() => {
    scopeRef.current = companyId;
    setNewCompanyDoc(createCompanyDocumentForm());
    setShowForm(false);
    setDocumentError('');
    setDocumentBusy(false);
    return () => { scopeRef.current = null; };
  }, [companyId, setNewCompanyDoc, setShowForm]);
  const changeDocument = async (path, options) => {
    const owner = companyId;
    if (!owner || documentBusy) return;
    setDocumentBusy(true);
    setDocumentError('');
    try {
      const response = await fetch(API + path, { ...options, headers: {
        'Content-Type': 'application/json', 'X-Company-Id': String(owner),
        'X-Company-Mode': 'company', ...options.headers,
      }});
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(typeof data.detail === 'string' ? data.detail : 'Не удалось сохранить изменения');
      }
      if (scopeRef.current !== owner) return;
      await loadAll();
      if (scopeRef.current !== owner) return;
      setNewCompanyDoc(createCompanyDocumentForm());
      setShowForm(false);
    } catch (error) {
      if (scopeRef.current === owner) setDocumentError(error.message);
    } finally {
      if (scopeRef.current === owner) setDocumentBusy(false);
    }
  };
  const uploadDocument = async (event) => {
    const file = event.target.files[0];
    const owner = companyId;
    if (!file || !owner || documentBusy) return;
    setDocumentBusy(true);
    setDocumentError('');
    try {
      const url = await uploadPhoto(file, { context: 'company-documents' });
      if (scopeRef.current !== owner) return;
      if (!url) throw new Error('Не удалось загрузить файл');
      setNewCompanyDoc(prev => ({ ...prev, companyId: owner, fileUrl: url }));
    } catch (error) {
      if (scopeRef.current === owner) setDocumentError(error.message);
    } finally {
      if (scopeRef.current === owner) setDocumentBusy(false);
    }
  };
  const canManageMaxSupport = ['system_owner','platform_admin'].includes(user?.platformRole);
  const canManageSitePricing = ['system_owner', 'platform_admin'].includes(user?.role);
  const canManageArchive = ['директор', 'зам_директора'].includes(user?.role);
  const canExport = user?.role === 'директор';
  const canReviewMax = canManageArchive && (!user.supportDataSession || canManageMaxSupport);
  const tabPermissions = {canManageSitePricing,canManageArchive,canExport,canReviewMax};
  // A saved tab from another role may no longer be visible. Use an available
  // tab instead of rendering an empty or stale workspace.
  const activeTab = settingsTabsFor(tabPermissions).some(([id])=>id===settingsTab) ? settingsTab : 'requisites';

  const missing = Object.entries({fullName:'Наименование',inn:'ИНН',directorName:'Руководитель',bankName:'Банк',rs:'Расчётный счёт'})
    .filter(([key])=>!String(companyRequisites?.[key] || '').trim()).map(([,label])=>label);
  return (
    <div>
      <SettingsTabsNav settingsTab={activeTab} setSettingsTab={setSettingsTab} btnO={btnO} btnG={btnG} {...tabPermissions}/>

      {activeTab==='requisites'&&(<div>
        <div style={{...card,padding:'24px',marginBottom:'20px'}}>
          <h3 style={{color:C.text,marginBottom:'20px',fontWeight:'700',fontSize:'16px'}}>🏢 Реквизиты организации</h3>
          <CompanyCardUpload
            API={API}
            C={C}
            inp={inp}
            btnG={btnG}
            btnO={btnO}
            uploadPhoto={uploadPhoto}
            context="company-requisites-card"
            projectName={companyReqForm.fullName || 'Реквизиты компании'}
            onParsed={result => setCompanyReqForm(current => applyRecognizedForm(current, companyFormFromRecognition(result)))}
          />
          <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'12px'}}>
            <label>Часовой пояс компании
              <select style={inp} value={companyReqForm.timeZone || 'Europe/Moscow'}
                onChange={e=>setCompanyReqForm({...companyReqForm,timeZone:e.target.value})}>
                {['Europe/Kaliningrad','Europe/Moscow','Europe/Samara','Asia/Yekaterinburg','Asia/Omsk',
                  'Asia/Krasnoyarsk','Asia/Irkutsk','Asia/Yakutsk','Asia/Vladivostok','Asia/Magadan','Asia/Kamchatka']
                  .map((zone,i)=><option key={zone} value={zone}>{'UTC+'+(i+2)+' · '+['Калининград','Москва','Самара','Екатеринбург','Омск','Красноярск','Иркутск','Якутск','Владивосток','Магадан','Камчатка'][i]}</option>)}
              </select>
            </label>
            <input placeholder="Полное название организации" value={companyReqForm.fullName} onChange={e=>setCompanyReqForm({...companyReqForm,fullName:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
            <input placeholder="Краткое название" value={companyReqForm.shortName} onChange={e=>setCompanyReqForm({...companyReqForm,shortName:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="ИНН" value={companyReqForm.inn} onChange={e=>setCompanyReqForm({...companyReqForm,inn:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="КПП" value={companyReqForm.kpp} onChange={e=>setCompanyReqForm({...companyReqForm,kpp:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="ОГРН" value={companyReqForm.ogrn} onChange={e=>setCompanyReqForm({...companyReqForm,ogrn:e.target.value})} style={{...inp,marginBottom:0}}/>
            <label style={{gridColumn:'1 / -1'}}>ОКПО
              <input inputMode="numeric" placeholder="8 или 10 цифр" maxLength={10} value={companyReqForm.okpo || ''}
                onChange={e=>setCompanyReqForm({...companyReqForm,okpo:e.target.value})} style={{...inp,marginBottom:0}}/>
            </label>
            <input placeholder="Юридический адрес" value={companyReqForm.legalAddress} onChange={e=>setCompanyReqForm({...companyReqForm,legalAddress:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
            <input placeholder="Фактический адрес" value={companyReqForm.actualAddress} onChange={e=>setCompanyReqForm({...companyReqForm,actualAddress:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
            <input placeholder="Телефон" value={companyReqForm.phone} onChange={e=>setCompanyReqForm({...companyReqForm,phone:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="Email" value={companyReqForm.email} onChange={e=>setCompanyReqForm({...companyReqForm,email:e.target.value})} style={{...inp,marginBottom:0}}/>
          </div>
          <div style={{borderTop:'1.5px solid '+C.border,marginTop:'20px',paddingTop:'20px'}}>
            <b style={{color:C.text,fontSize:'14px',display:'block',marginBottom:'12px'}}>Руководство</b>
            <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'12px'}}>
              <input placeholder="ФИО директора" value={companyReqForm.directorName} onChange={e=>setCompanyReqForm({...companyReqForm,directorName:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input placeholder="Должность" value={companyReqForm.directorPosition} onChange={e=>setCompanyReqForm({...companyReqForm,directorPosition:e.target.value})} style={{...inp,marginBottom:0}}/>
              <label style={{gridColumn:'1 / -1'}}>Главный бухгалтер
                <input placeholder="ФИО главного бухгалтера" maxLength={255} value={companyReqForm.chiefAccountant || ''}
                  onChange={e=>setCompanyReqForm({...companyReqForm,chiefAccountant:e.target.value})} style={{...inp,marginBottom:0}}/>
              </label>
              <input placeholder="Действует на основании" value={companyReqForm.basis} onChange={e=>setCompanyReqForm({...companyReqForm,basis:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
            </div>
          </div>
          <div style={{borderTop:'1.5px solid '+C.border,marginTop:'20px',paddingTop:'20px'}}>
            <b style={{color:C.text,fontSize:'14px',display:'block',marginBottom:'12px'}}>Банковские реквизиты</b>
            <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'12px'}}>
              <input placeholder="Банк" value={companyReqForm.bankName} onChange={e=>setCompanyReqForm({...companyReqForm,bankName:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
              <input placeholder="БИК" value={companyReqForm.bik} onChange={e=>setCompanyReqForm({...companyReqForm,bik:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input placeholder="Расчётный счёт" value={companyReqForm.rs} onChange={e=>setCompanyReqForm({...companyReqForm,rs:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input placeholder="Корр. счёт" value={companyReqForm.ks} onChange={e=>setCompanyReqForm({...companyReqForm,ks:e.target.value})} style={{...inp,marginBottom:0}}/>
            </div>
          </div>
          {companyReqForm.okpo && !/^[0-9]{8}(?:[0-9]{2})?$/.test(companyReqForm.okpo) &&
            <p role="alert" style={{color:C.danger}}>ОКПО должен содержать 8 или 10 цифр.</p>}
          <button disabled={Boolean(companyReqForm.okpo && !/^[0-9]{8}(?:[0-9]{2})?$/.test(companyReqForm.okpo))} onClick={async()=>{const saved=await saveCompanyRequisites();if(saved){setCompanyRequisites(saved);setCompanyReqForm(saved);}}} style={{...btnO,marginTop:'20px',padding:'12px 30px',fontSize:'15px'}}><Check size={16}/>Сохранить реквизиты</button>
        </div>
        <CompanyAiSettings API={API} C={C} btnO={btnO} btnG={btnG} card={card} companyId={companyId} user={user}/>
        {missing.length > 0 && <p role="note">Не заполнены следующие реквизиты — {missing.join(', ')}. Проверьте их перед печатью.</p>}
        {!missing.length && (<div style={{...card,padding:'20px',backgroundColor:C.successLight,border:'1.5px solid '+C.successBorder}}>
          <b style={{color:C.success,fontSize:'14px',display:'block',marginBottom:'10px'}}>✅ Реквизиты компании сохранены</b>
          <p style={{color:C.text,margin:'3px 0',fontSize:'13px'}}>{companyRequisites.fullName}</p>
          <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{'ИНН: '+companyRequisites.inn+(companyRequisites.kpp?' · КПП: '+companyRequisites.kpp:'')+(companyRequisites.ogrn?' · ОГРН: '+companyRequisites.ogrn:'')}</p>
          <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{'Директор: '+companyRequisites.directorName}</p>
          <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{'Банк: '+companyRequisites.bankName+' · Р/с: '+companyRequisites.rs}</p>
        </div>)}
      </div>)}

      {activeTab==='documents'&&(<div>
        {user?.role==='директор'&&(
          <ClientContractsReadOnlyPanel API={API} C={C} card={card} btnG={btnG}/>
        )}
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px'}}>
          <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>Юридические документы</b>
          <button disabled={!companyId || documentBusy} onClick={()=>setShowForm(!showForm)} style={btnO}><Plus size={14}/>Добавить документ</button>
        </div>
        {!companyId&&<p role="status">Выберите компанию, чтобы открыть её юридические документы.</p>}
        {documentError&&<p role="alert" style={{color:C.danger || C.text}}>{documentError}</p>}
        {companyId&&showForm&&(<div style={{...card,padding:'20px',marginBottom:'16px'}}>
          <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px'}}>
            <input placeholder="Название документа *" value={newCompanyDoc.name} onChange={e=>setNewCompanyDoc({...newCompanyDoc,name:e.target.value})} style={{...inp,marginBottom:0}}/>
            <select value={newCompanyDoc.docType} onChange={e=>setNewCompanyDoc({...newCompanyDoc,docType:e.target.value})} style={{...inp,marginBottom:0}}>{COMPANY_DOC_TYPES.map(t=><option key={t}>{t}</option>)}</select>
            <input type="date" placeholder="Срок действия" value={newCompanyDoc.expiresAt} onChange={e=>setNewCompanyDoc({...newCompanyDoc,expiresAt:e.target.value})} style={{...inp,marginBottom:0}}/>
            <label style={{cursor:'pointer',backgroundColor:C.infoLight,padding:'10px',borderRadius:'8px',fontSize:'13px',color:C.info,border:'1.5px solid '+C.infoBorder,display:'flex',alignItems:'center',gap:'8px'}}><Upload size={14}/>Загрузить файл<input type="file" accept="image/*,application/pdf" style={{display:'none'}} disabled={documentBusy} onChange={uploadDocument} /></label>
          </div>
          {newCompanyDoc.fileUrl&&<p style={{color:C.success,fontSize:'12px',marginTop:'8px'}}>✅ Файл загружен</p>}
          <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px',marginTop:'12px'}}><button disabled={documentBusy || !newCompanyDoc.name.trim() || !newCompanyDoc.fileUrl} onClick={()=>changeDocument('/company-documents',{method:'POST',body:JSON.stringify({...newCompanyDoc,companyId})})} style={btnO}><Check size={14}/>Сохранить</button><button onClick={()=>setShowForm(false)} style={btnG}><X size={14}/>Отмена</button></div>
        </div>)}
        {COMPANY_DOC_TYPES.map(docType=>{
          const docs=visibleDocuments.filter(d=>d.docType===docType);
          if(docs.length===0) return null;
          return(<div key={docType} style={{marginBottom:'16px'}}>
            <div style={{padding:'8px 12px',backgroundColor:C.bg,borderRadius:'8px',border:'1.5px solid '+C.border,marginBottom:'8px'}}><b style={{color:C.accent,fontSize:'12px'}}>{'📄 '+docType}</b></div>
            {docs.map(doc=>(<div key={doc.id} style={{...card,padding:'14px',marginBottom:'6px',marginLeft:'12px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
              <div><b style={{color:C.text,fontSize:'13px'}}>{doc.name}</b><p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{doc.uploadedBy+(doc.expiresAt?' · до '+doc.expiresAt:'')}</p></div>
              <div style={{display:'flex',gap:'6px'}}>
                {doc.fileUrl&&<button onClick={()=>setShowPhotoModal(doc.fileUrl)} style={btnB}><Eye size={13}/>Открыть</button>}
                <button aria-label="Удалить запись" title="Удалить запись" disabled={documentBusy} onClick={()=>changeDocument('/company-documents/'+doc.id,{method:'DELETE'})} style={{...btnR,padding:'5px 8px'}}><Trash2 size={11}/></button>
              </div>
            </div>))}
          </div>);
        })}
        {companyId&&visibleDocuments.length===0&&<div style={{...card,padding:'40px',textAlign:'center',color:C.textMuted}}><FileText size={48} style={{marginBottom:'15px',opacity:0.3}}/><p>Документов нет — загрузите первый!</p></div>}
      </div>)}

      {/* Keep the existing operation state when the user switches tabs. */}
      {canExport && (
        <div hidden={activeTab!=='archive'} style={{display:activeTab==='archive'?undefined:'none'}}>
          <CompanyDataExportCard API={API} companyId={companyId} C={C} card={card} btnO={btnO} btnG={btnG} />
        </div>
      )}
      {canReviewMax && (
        <div hidden={activeTab!=='maxReview'} style={{display:activeTab==='maxReview'?undefined:'none'}}>
          <MaxDeliveryReview key={[companyId,user.id,user.supportDataSession?.id].join('/')}
            API={API} companyId={companyId} C={C} card={card} btnO={btnO} btnG={btnG}
            readOnly={Boolean(user.supportDataSession && user.supportDataSession.accessMode !== 'write')} />
        </div>
      )}

      {activeTab==='archive'&&canManageArchive&&<CompanyDocumentArchive API={API} companyId={companyId} C={C} card={card} inp={inp} btnG={btnG} setShowPhotoModal={setShowPhotoModal}/>}

      {activeTab==='sitePricing'&&canManageSitePricing&&(
        <SitePricingSettingsPanel API={API} C={C} card={card} inp={inp} btnO={btnO} btnG={btnG}/>
      )}
    </div>
  );
}
