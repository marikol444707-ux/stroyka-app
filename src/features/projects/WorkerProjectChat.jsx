import React, {useState} from 'react';
import './workerProjectChat.css';
import ProjectChatTab from './ProjectChatTab';
import {projectChatCacheKey} from '../data-loaders/dataLoadActions';

function Conversation({API, project, companyId, ...props}) {
  const [messages,setMessages]=useState({});
  const [draft,setDraft]=useState('');
  const [error,setError]=useState('');
  const headers={'X-Company-Id':String(companyId)};
  const load=async name=>{
    try {
      const res=await fetch(API+'/project-chat/'+encodeURIComponent(name),{headers});
      const rows=await res.json();
      if (!res.ok || !Array.isArray(rows)) throw new Error('Не удалось открыть чат');
      setMessages({[projectChatCacheKey(companyId,name)]:rows});
      setError('');
    } catch(e) {setError('Не удалось открыть чат объекта');}
  };
  const send=async (projectName,text)=>{
    if (!text.trim()) return;
    try{
      const res=await fetch(API+'/project-chat',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify({projectName,text:text.trim()})});
      if (!res.ok) throw new Error('Чат недоступен');
      setDraft('');
      await load(projectName);
    }catch(e){setError('Не удалось отправить сообщение');}
  };
  return <>{error && <p role="alert">{error}</p>}
    <ProjectChatTab {...props} showDestination project={project} companyId={companyId}
      projectChatMessage={draft} setProjectChatMessage={setDraft} projectChatMessages={messages}
      loadProjectChat={load} sendProjectChatMessage={send}/>
  </>;
}

export default function WorkerProjectChat({projects=[],companyId,...props}){
  const [selected,setSelected]=useState('');
  const available=projects.filter(p=>Number(companyId)>0 && Number(p.companyId ?? p.company_id)===Number(companyId));
  const project=available.find(p=>String(p.id)===selected)||available[0];
  if (!project) return null;
  return <section style={{...props.card,padding:12,marginBottom:12}}>
    <select className="executor-chat-project" aria-label="Чат объекта" value={project.id} onChange={e=>setSelected(e.target.value)}>
      {available.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
    <Conversation key={[companyId,props.user.id,project.id].join(':')} project={project} companyId={companyId} {...props}/>
  </section>;
}
