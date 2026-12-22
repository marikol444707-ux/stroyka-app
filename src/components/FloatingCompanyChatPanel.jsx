import React from 'react';
import { Camera, MessageSquare, X } from 'lucide-react';

import { API } from '../api';
import { createFileSrc } from '../utils/appRuntimeUtils';
import useProtectedFileObjectUrl, { isProtectedTenantFileUrl } from '../features/uploads/useProtectedFileObjectUrl';

const fileSrc = createFileSrc(API);

function CompanyPhoto({url}) {
  const {src, loading} = useProtectedFileObjectUrl(url, fileSrc);
  if (loading) return <span role="status">Загрузка фото…</span>;
  return src ? <a href={src} target="_blank" rel="noopener noreferrer" aria-label="Открыть фото в новой вкладке">
    <img alt="Фото в сообщении" src={src} style={{display:'block',maxWidth:'100%',maxHeight:180,borderRadius:8}}/>
  </a> : <span role="status">Фото недоступно</span>;
}

export default function FloatingCompanyChatPanel({
  showChatPanel,
  setShowChatPanel,
  companyMessages,
  user,
  companyChatInput,
  setCompanyChatInput,
  sendCompanyChatMessage,
  uploadPhoto,
}) {
  const photoInput = React.useRef(null);
  if (!showChatPanel) return null;
  const noop = () => {};
  const safeFn = (fn, fallback = noop) => (typeof fn === 'function' ? fn : fallback);
  const closeChat = () => safeFn(setShowChatPanel)(false);
  const updateInput = safeFn(setCompanyChatInput);
  const sendMessage = safeFn(sendCompanyChatMessage);
  const savePhoto = typeof uploadPhoto === 'function' ? uploadPhoto : async () => '';
  const messages = Array.isArray(companyMessages) ? companyMessages : [];
  const userName = user?.name || '';
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 640;
  const send = async () => {
    if (!companyChatInput?.trim()) return false;
    try {
      const delivered = await sendMessage(companyChatInput, '');
      if (delivered) updateInput('');
      return Boolean(delivered);
    } catch (_error) {
      return false;
    }
  };

  return (
    <>
      <div onMouseDown={e=>{e.preventDefault();closeChat();}} style={{position:'fixed',top:0,left:0,right:0,bottom:'calc(60px + var(--safe-bottom))',backgroundColor:'rgba(0,0,0,0.5)',zIndex:399}}/>
      <div style={{position:'fixed',bottom:`calc(${isMobile?'72px':'70px'} + var(--safe-bottom))`,left:isMobile?'max(12px, var(--safe-left))':undefined,right:'max(12px, var(--safe-right))',width:isMobile?'auto':'340px',maxWidth:'calc(100vw - var(--safe-left) - var(--safe-right) - 24px)',maxHeight:'calc(100dvh - var(--safe-top) - var(--safe-bottom) - 96px)',height:isMobile?'min(70dvh, 520px, calc(100dvh - var(--safe-top) - var(--safe-bottom) - 96px))':'460px',backgroundColor:'#0f172a',borderRadius:'16px',zIndex:400,display:'flex',flexDirection:'column',boxShadow:'0 8px 32px rgba(0,0,0,0.5)',border:'1px solid rgba(148,163,184,0.18)',boxSizing:'border-box',overflow:'hidden'}}>
        <div style={{padding:'16px',borderBottom:'1px solid rgba(148,163,184,0.18)',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <b style={{color:'#f8fafc',fontSize:'16px'}}>💬 Чат</b>
          <button  title="Закрыть чат" type="button" aria-label="Закрыть чат" onClick={closeChat} style={{minWidth:44,minHeight:44,background:'none',border:'none',cursor:'pointer',color:'#94a3b8'}}><X size={20}/></button>
        </div>
        <div style={{flex:1,overflowY:'auto',padding:'12px',display:'flex',flexDirection:'column',gap:'8px'}}>
          {messages.slice(-20).map((msg,i)=>(
            <div key={msg.id ?? i} style={{display:'flex',overflowWrap:'anywhere',justifyContent:(msg.author_name||msg.author)===userName?'flex-end':'flex-start'}}>
              <div style={{maxWidth:'80%',padding:'10px 14px',borderRadius:(msg.author_name||msg.author)===userName?'16px 16px 4px 16px':'16px 16px 16px 4px',backgroundColor:(msg.author_name||msg.author)===userName?'#ea580c':'rgba(30,41,59,0.8)',color:'#f8fafc',fontSize:'13px',lineHeight:'1.5'}}>
                {(msg.author_name||msg.author)!==userName&&<div style={{fontSize:'11px',color:'#94a3b8',marginBottom:'4px',fontWeight:'600'}}>{msg.author_name||msg.author}</div>}
                {msg.text}
                {isProtectedTenantFileUrl(msg.photo_url) && <CompanyPhoto url={msg.photo_url}/>}
                <div style={{fontSize:'10px',color:'rgba(255,255,255,0.5)',marginTop:'4px',textAlign:'right'}}>{msg.time}</div>
              </div>
            </div>
          ))}
          {messages.length===0&&<div style={{textAlign:'center',color:'#94a3b8',padding:'30px',fontSize:'14px'}}>Нет сообщений</div>}
        </div>
        <div style={{alignItems:'center',flexWrap:'wrap',padding:'12px',borderTop:'1px solid rgba(148,163,184,0.18)',display:'flex',gap:'8px',minWidth:0}}>
          <button type="button" aria-label="Прикрепить фото" title="Прикрепить фото"
            onClick={()=>photoInput.current?.click()}
            style={{minWidth:44,minHeight:44,background:'#1e293b',border:'1px solid #475569',borderRadius:10,cursor:'pointer'}}>
            <Camera size={18} color="#cbd5e1"/>
          </button>
          <input ref={photoInput} type="file" accept="image/*" hidden onChange={async e=>{
            const file=e.target.files?.[0];
            e.target.value='';
            if (!file) return;
            const url=await savePhoto(file,{context:'company-chat',preferProtectedUrl:true,projectScoped:false});
            if (url) await sendMessage('[Фото]',url);
          }}/>
          <input placeholder="Сообщение..." value={companyChatInput||''} onChange={e=>updateInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&companyChatInput?.trim()){e.preventDefault();send();}}} style={{flex:1,minWidth:0,padding:'10px 14px',backgroundColor:'rgba(30,41,59,0.8)',border:'1px solid rgba(148,163,184,0.18)',borderRadius:'12px',color:'#f8fafc',fontSize:'13px',outline:'none'}}/>
          <button  title="Отправить сообщение" type="button" aria-label="Отправить сообщение" onClick={send} style={{minWidth:44,minHeight:44,padding:'10px 16px',backgroundColor:'#ea580c',border:'none',borderRadius:'12px',color:'white',cursor:'pointer'}}><MessageSquare size={16}/></button>
        </div>
      </div>
    </>
  );
}
