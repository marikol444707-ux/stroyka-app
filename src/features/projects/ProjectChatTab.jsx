import { moscowTime, useCompanyZone } from '../../utils/moscowTime';
import React from 'react';
import {projectChatFeed} from '../data-loaders/dataLoadActions';

export default function ProjectChatTab({
  companyId,
  C,
  btnG,
  btnO,
  fileSrc = value=>value,
  inp,
  loadProjectChat,
  project,
  projectChatMessage,
  projectChatMessages,
  roleColor = ()=>C.text,
  sendProjectChatMessage,
  setProjectChatMessage,
  setShowPhotoModal,
  showDestination = false,
  user,
}) {
  const inputId = React.useId();
  const sendLabel = showDestination ? `Отправить в чат объекта «${project.name}»` : 'Отправить сообщение';
  const zone=useCompanyZone();
  const feed = projectChatFeed(projectChatMessages, companyId, project.name);
  const messages = feed.messages;
  const loadRef = React.useRef(loadProjectChat);
  loadRef.current = loadProjectChat;
  React.useEffect(()=>{
    if (feed.key) loadRef.current?.(project.name);
  },[feed.key,project.name]);

  return (
    <div>
      <b style={{ color: C.text, display: 'block', marginBottom: '15px' }}>Чат проекта</b>
      <div style={{ backgroundColor: C.bg, borderRadius: '12px', padding: '15px', minHeight: '250px', maxHeight: '350px', overflowY: 'auto', marginBottom: '15px', display: 'flex', flexDirection: 'column', gap: '10px', border: '1.5px solid ' + C.border }}>
        {messages.length === 0 ? (
          <p style={{ color: C.textMuted, textAlign: 'center', margin: 'auto', fontSize: '13px' }}>Нет сообщений</p>
        ) : messages.map(message => {
          const isMe = message.authorName === user.name;
          const messagePhoto = fileSrc(message.photoUrl || message.photo_url);

          return (
            <div key={message.id} style={{ display: 'flex', justifyContent: isMe ? 'flex-end' : 'flex-start' }}>
              <div style={{ maxWidth: '80%', backgroundColor: isMe ? C.accent : C.bgWhite, color: isMe ? 'white' : C.text, padding: '10px 14px', borderRadius: isMe ? '16px 16px 4px 16px' : '16px 16px 16px 4px', border: '1.5px solid ' + (isMe ? C.accent : C.border) }}>
                {!isMe && (
                  <div style={{ fontSize: '11px', fontWeight: '700', color: roleColor(message.authorRole), marginBottom: '4px' }}>
                    {message.authorName}
                  </div>
                )}
                {message.text && <p style={{ margin: 0, fontSize: '13px' }}>{message.text}</p>}
                {messagePhoto && <img src={messagePhoto} alt="" style={{ width: '180px', borderRadius: '8px', display: 'block', marginTop: '6px', cursor: 'pointer' }} onClick={() => setShowPhotoModal(messagePhoto)} />}
                <div style={{ fontSize: '10px', color: isMe ? 'rgba(255,255,255,0.7)' : C.textMuted, marginTop: '4px', textAlign: 'right' }}>
                  {message.createdAt ? moscowTime(message.createdAt,false,zone) : ''}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {showDestination && <label className="executor-chat-target" htmlFor={inputId}>Чат объекта «{project.name}»</label>}
      <div style={{ display: 'flex', gap: '8px' }}>
        <input
          id={inputId}
          placeholder="Написать..."
          value={projectChatMessage}
          onChange={event => setProjectChatMessage(event.target.value)}
          onKeyDown={event => event.key === 'Enter' && sendProjectChatMessage(project.name, projectChatMessage, '')}
          style={{ ...inp, marginBottom: 0, flex: 1 }}
        />
        <button aria-label={sendLabel} title={sendLabel}
          onClick={() => {
            if (!feed.loaded) loadProjectChat(project.name);
            sendProjectChatMessage(project.name, projectChatMessage, '');
          }}
          style={btnO}
        >
          ➤
        </button>
      </div>
      {!feed.loaded && (
        <button onClick={() => loadProjectChat(project.name)} style={{ ...btnG, marginTop: '8px', fontSize: '12px' }}>
          Загрузить чат
        </button>
      )}
    </div>
  );
}
