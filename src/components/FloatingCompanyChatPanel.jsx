import React from 'react';
import { Camera, MessageSquare, X } from 'lucide-react';

import { API } from '../api';
import { createFileSrc } from '../utils/appRuntimeUtils';
import useProtectedFileObjectUrl, { isProtectedTenantFileUrl } from '../features/uploads/useProtectedFileObjectUrl';

import './FloatingCompanyChatPanel.css';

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
  const closeButton = React.useRef(null);
  const sendButton = React.useRef(null);
  const messageLog = React.useRef(null);
  const opener = React.useRef(null);
  const headingId = React.useId();
  const messages = Array.isArray(companyMessages) ? companyMessages : [];
  const hasMessages = messages.length > 0;

  React.useLayoutEffect(() => {
    if (!showChatPanel) return;
    const previous = document.activeElement;
    if (previous !== closeButton.current) opener.current = previous;
    closeButton.current?.focus({preventScroll:true});
  }, [showChatPanel]);

  // The first batch may arrive after opening. A later refresh must not
  // take focus or scroll someone away from the history they are reading.
  React.useLayoutEffect(() => {
    const log = messageLog.current;
    if (showChatPanel && hasMessages && log) log.scrollTop = log.scrollHeight;
  }, [showChatPanel, hasMessages]);

  if (!showChatPanel) return null;
  const noop = () => {};
  const safeFn = (fn, fallback = noop) => (typeof fn === 'function' ? fn : fallback);
  const closeChat = () => {
    safeFn(setShowChatPanel)(false);
    if (opener.current?.isConnected) opener.current.focus({preventScroll:true});
  };
  const handleDialogKey = event => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeChat();
    } else if (event.key === 'Tab') {
      const first = closeButton.current;
      const last = sendButton.current;
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  };
  const updateInput = safeFn(setCompanyChatInput);
  const sendMessage = safeFn(sendCompanyChatMessage);
  const savePhoto = typeof uploadPhoto === 'function' ? uploadPhoto : async () => '';
  const userName = user?.name || '';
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
      <div className="day-chat-backdrop" onMouseDown={e => {e.preventDefault(); closeChat();}}/>
      <div className="day-chat" role="dialog" aria-modal="true" aria-labelledby={headingId} onKeyDown={handleDialogKey}>
        <div className="day-chat-heading">
          <MessageSquare aria-hidden="true" size={20}/>
          <b id={headingId}>Чат компании</b>
          <button ref={closeButton} title="Закрыть чат" type="button" aria-label="Закрыть чат" onClick={closeChat}>
            <X size={20}/>
          </button>
        </div>
        <div className="day-chat-log" ref={messageLog} role="log" aria-label="История сообщений" tabIndex={0}>
          {messages.slice(-20).map((msg,i) => {
            const author = msg.author_name || msg.author;
            const mine = author === userName;
            return (
              <div key={msg.id ?? i} className={mine ? 'day-chat-message day-chat-own' : 'day-chat-message'}>
                {!mine && <b>{author}</b>}
                {msg.text}
                {isProtectedTenantFileUrl(msg.photo_url) && <CompanyPhoto url={msg.photo_url}/>}
                <div className="day-chat-time">{msg.time}</div>
              </div>
            );
          })}
          {messages.length === 0 && <div className="day-chat-empty">Нет сообщений</div>}
        </div>
        <div className="day-chat-compose">
          <button type="button" aria-label="Прикрепить фото" title="Прикрепить фото"
            onClick={() => photoInput.current?.click()}>
            <Camera size={19}/>
          </button>
          <input ref={photoInput} aria-label="Файл изображения" type="file" accept="image/*" hidden onChange={async e=>{
            const file=e.target.files?.[0];
            e.target.value='';
            if (!file) return;
            const url=await savePhoto(file,{context:'company-chat',preferProtectedUrl:true,projectScoped:false});
            if (url) await sendMessage('[Фото]',url);
          }}/>
          <input type="text" aria-label="Сообщение" placeholder="Сообщение..." value={companyChatInput || ''}
            onChange={e => updateInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && companyChatInput?.trim()) {
                e.preventDefault();
                send();
              }
            }}/>
          <button ref={sendButton} className="day-chat-send" title="Отправить сообщение" type="button"
            aria-label="Отправить сообщение" onClick={send}>
            <MessageSquare size={18}/>
          </button>
        </div>
      </div>
    </>
  );
}
