import SubmitButton from './common/SubmitButton';
import React from 'react';
import { Check, Edit2, Plus, Search, Trash2, X } from 'lucide-react';
import { createClientForm } from '../features/projects/projectInitialForms';
import CompanyCardUpload from '../features/requisites/CompanyCardUpload';
import { applyRecognizedForm, clientFormFromRecognition } from '../features/requisites/applyRecognizedForm';

export default function ClientsPage({
  C,
  card,
  inp,
  btnO,
  btnG,
  btnR,
  clients,
  projects,
  showForm,
  setShowForm,
  editingItem,
  setEditingItem,
  newClient,
  setNewClient,
  saveClient,
  listSearch,
  setListSearch,
  expandedClient,
  setExpandedClient,
  deleteClient,
  matchSearch,
  isMobile = false,
  API,
  uploadPhoto,
}) {
  const filteredClients = (clients || []).filter(c => matchSearch(listSearch, c.name, c.phone, c.email));
  const fieldStyle = {...inp,marginBottom:0,minWidth:0,width:'100%',boxSizing:'border-box'};

  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'20px',gap:'10px',flexWrap:'wrap'}}>
        <button onClick={()=>{setShowForm(!showForm);setEditingItem(null);setNewClient(createClientForm());}} style={{...btnO,width:isMobile?'100%':'auto',justifyContent:'center',minHeight:isMobile?'44px':undefined}}><Plus size={14}/>Новый клиент</button>
      </div>
      {showForm&&(<div style={{...card,padding:isMobile?'14px':'20px',marginBottom:'20px',maxWidth:isMobile?'720px':undefined,marginLeft:isMobile?'auto':undefined,marginRight:isMobile?'auto':undefined}}>
        <h3 style={{color:C.text,marginBottom:'15px',fontWeight:'700'}}>{editingItem?'Редактировать':'Новый клиент'}</h3>
        <p style={{color:C.textSec,fontSize:'12px',margin:'-8px 0 14px',lineHeight:1.45}}>Карточка заказчика используется в договоре объекта и следующих документах. Сохранённые договоры не меняются при последующем редактировании карточки.</p>
        <CompanyCardUpload
          API={API}
          C={C}
          inp={inp}
          btnG={btnG}
          btnO={btnO}
          uploadPhoto={uploadPhoto}
          context="crm-client-card"
          projectName={newClient.name || 'Заказчик'}
          onParsed={result => setNewClient(current => applyRecognizedForm(current, clientFormFromRecognition(result)))}
        />
        <div style={{display:'grid',gridTemplateColumns:isMobile?'1fr':'repeat(auto-fit,minmax(200px,1fr))',gap:'10px'}}>
          <input aria-label="Название заказчика" placeholder="Полное название *" value={newClient.name||''} onChange={e=>setNewClient({...newClient,name:e.target.value})} style={fieldStyle}/>
          <input aria-label="ИНН заказчика" placeholder="ИНН" inputMode="numeric" value={newClient.inn||''} onChange={e=>setNewClient({...newClient,inn:e.target.value.replace(/\D/g,'').slice(0,12)})} style={fieldStyle}/>
          <input aria-label="КПП заказчика" placeholder="КПП" inputMode="numeric" value={newClient.kpp||''} onChange={e=>setNewClient({...newClient,kpp:e.target.value.replace(/\D/g,'').slice(0,9)})} style={fieldStyle}/>
          <input aria-label="ОГРН заказчика" placeholder="ОГРН / ОГРНИП" inputMode="numeric" value={newClient.ogrn||''} onChange={e=>setNewClient({...newClient,ogrn:e.target.value.replace(/\D/g,'').slice(0,15)})} style={fieldStyle}/>
          <input placeholder="Телефон" value={newClient.phone||''} onChange={e=>setNewClient({...newClient,phone:e.target.value})} style={fieldStyle}/>
          <input placeholder="Email" value={newClient.email||''} onChange={e=>setNewClient({...newClient,email:e.target.value})} style={fieldStyle}/>
          <select value={newClient.status} onChange={e=>setNewClient({...newClient,status:e.target.value})} style={fieldStyle}>{['Активный','Потенциальный','Завершён'].map(s=><option key={s}>{s}</option>)}</select>
        </div>
        <details style={{marginTop:'12px',border:'1.5px solid '+C.border,borderRadius:'10px',padding:'12px'}}>
          <summary style={{cursor:'pointer',color:C.text,fontWeight:700,fontSize:'13px'}}>Адрес и подписант договора</summary>
          <div style={{display:'grid',gridTemplateColumns:isMobile?'1fr':'repeat(2,minmax(0,1fr))',gap:'10px',marginTop:'12px'}}>
            <input placeholder="Юридический адрес" value={newClient.legalAddress||''} onChange={e=>setNewClient({...newClient,legalAddress:e.target.value})} style={fieldStyle}/>
            <input placeholder="Фактический адрес" value={newClient.actualAddress||''} onChange={e=>setNewClient({...newClient,actualAddress:e.target.value})} style={fieldStyle}/>
            <input placeholder="ФИО подписанта" value={newClient.directorName||''} onChange={e=>setNewClient({...newClient,directorName:e.target.value})} style={fieldStyle}/>
            <input placeholder="Должность подписанта" value={newClient.directorPosition||''} onChange={e=>setNewClient({...newClient,directorPosition:e.target.value})} style={fieldStyle}/>
            <input placeholder="Действует на основании" value={newClient.basis||''} onChange={e=>setNewClient({...newClient,basis:e.target.value})} style={{...fieldStyle,gridColumn:isMobile?'auto':'span 2'}}/>
          </div>
        </details>
        <details style={{marginTop:'10px',border:'1.5px solid '+C.border,borderRadius:'10px',padding:'12px'}}>
          <summary style={{cursor:'pointer',color:C.text,fontWeight:700,fontSize:'13px'}}>Банковские реквизиты</summary>
          <div style={{display:'grid',gridTemplateColumns:isMobile?'1fr':'repeat(2,minmax(0,1fr))',gap:'10px',marginTop:'12px'}}>
            <input placeholder="Банк" value={newClient.bankName||''} onChange={e=>setNewClient({...newClient,bankName:e.target.value})} style={fieldStyle}/>
            <input placeholder="БИК" inputMode="numeric" value={newClient.bik||''} onChange={e=>setNewClient({...newClient,bik:e.target.value.replace(/\D/g,'').slice(0,9)})} style={fieldStyle}/>
            <input placeholder="Расчётный счёт" inputMode="numeric" value={newClient.rs||''} onChange={e=>setNewClient({...newClient,rs:e.target.value.replace(/\D/g,'').slice(0,20)})} style={fieldStyle}/>
            <input placeholder="Корреспондентский счёт" inputMode="numeric" value={newClient.ks||''} onChange={e=>setNewClient({...newClient,ks:e.target.value.replace(/\D/g,'').slice(0,20)})} style={fieldStyle}/>
          </div>
        </details>
        <textarea placeholder="Заметки" value={newClient.notes||''} onChange={e=>setNewClient({...newClient,notes:e.target.value})} style={{...fieldStyle,marginTop:'10px',height:isMobile?'88px':'60px',resize:'vertical'}}/>
        <div style={{alignItems:'center',display:'flex',gap:'10px',marginTop:'15px',flexWrap:'wrap'}}><SubmitButton onClick={saveClient} style={{...btnO,flex:isMobile?'1 1 160px':'0 0 auto',justifyContent:'center',minHeight:isMobile?'44px':undefined}}><Check size={14}/>{editingItem?'Сохранить':'Создать'}</SubmitButton><button onClick={()=>{setShowForm(false);setEditingItem(null);}} style={{...btnG,flex:isMobile?'1 1 140px':'0 0 auto',justifyContent:'center',minHeight:isMobile?'44px':undefined}}><X size={14}/>Отмена</button></div>
      </div>)}
      <div style={{position:'relative',marginBottom:'12px'}}>
        <Search size={14} style={{position:'absolute',left:'10px',top:'50%',transform:'translateY(-50%)',color:C.textMuted}}/>
        <input placeholder='🔍 Поиск клиента' value={listSearch} onChange={e=>setListSearch(e.target.value)} style={{...inp,marginBottom:0,paddingLeft:'32px'}}/>
      </div>
      {filteredClients.map(c=>(<div key={c.id} style={{...card,marginBottom:'10px'}}>
        <div style={{padding:isMobile?'14px':'16px',display:'flex',justifyContent:'space-between',alignItems:isMobile?'flex-start':'center',gap:'10px',cursor:'pointer',flexWrap:isMobile?'wrap':'nowrap'}} onClick={()=>setExpandedClient(expandedClient===c.id?null:c.id)}>
          <div style={{minWidth:0,flex:'1 1 220px'}}><b style={{color:C.text,fontSize:'14px',display:'block',overflowWrap:'anywhere'}}>{c.name}</b><p style={{color:C.textSec,margin:'3px 0',fontSize:'12px',overflowWrap:'anywhere'}}>{c.phone+(c.email?' · '+c.email:'')}</p></div>
          <div style={{flexWrap:'wrap',display:'flex',gap:'8px',alignItems:'center',flex:'0 0 auto'}}>
            <button aria-label="Редактировать" title="Редактировать" onClick={e=>{e.stopPropagation();setEditingItem(c);setNewClient({...c});setShowForm(true);}} style={{...btnG,padding:isMobile?'8px 10px':'5px 10px',fontSize:'11px',minWidth:isMobile?'38px':undefined,justifyContent:'center'}}><Edit2 size={11}/></button>
            <button aria-label="Удалить запись" title="Удалить запись" onClick={e=>{e.stopPropagation();deleteClient(c.id);}} style={{...btnR,padding:isMobile?'8px 10px':'5px 10px',fontSize:'11px',minWidth:isMobile?'38px':undefined,justifyContent:'center'}}><Trash2 size={11}/></button>
          </div>
        </div>
        {expandedClient===c.id&&(<div style={{borderTop:'1.5px solid '+C.border,padding:'16px'}}>
          <p style={{color:C.textSec,fontSize:'13px',overflowWrap:'anywhere'}}>{c.notes||'Заметок нет'}</p>
          <b style={{color:C.text,fontSize:'13px',display:'block',marginTop:'10px',marginBottom:'8px'}}>Проекты клиента:</b>
          {projects.filter(p=>p.client===c.name).map(p=>(<div key={p.id} style={{padding:'8px 10px',backgroundColor:C.bg,borderRadius:'8px',marginBottom:'6px',border:'1.5px solid '+C.border,display:'flex',justifyContent:'space-between',alignItems:'center',gap:'8px',flexWrap:isMobile?'wrap':'nowrap'}}><span style={{fontSize:'13px',color:C.text,overflowWrap:'anywhere'}}>{p.name}</span><span style={{fontSize:'12px',color:C.textSec}}>{p.status}</span></div>))}
          {projects.filter(p=>p.client===c.name).length===0&&<p style={{color:C.textMuted,fontSize:'12px'}}>Проектов нет</p>}
        </div>)}
      </div>))}
      {clients.length===0&&<div style={{...card,padding:'40px',textAlign:'center',color:C.textMuted}}>Клиентов нет</div>}
    </div>
  );
}
