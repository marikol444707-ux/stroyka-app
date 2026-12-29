import SubmitButton from './common/SubmitButton';
import React from 'react';
import { Check } from 'lucide-react';
import FormErrorNotice from './common/FormErrorNotice';

export default function ToolIssueModal({
  showIssueToolModal,
  setShowIssueToolModal,
  C,
  card,
  inp,
  btnO,
  btnG,
  issueToolData,
  setIssueToolData,
  masterProfiles,
  projects,
  issueTool,
}) {
  if (!showIssueToolModal) return null;
  const hasMaster = masterProfiles.some(mp => mp.fullName === issueToolData.masterName && Boolean(mp.fullName));
  return (
    <div style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',display:'flex',justifyContent:'center',alignItems:'center',zIndex:1500}}>
      <div role="dialog" aria-modal="true" aria-label="Выдать инструмент" style={{...card,padding:'clamp(16px, 5vw, 30px)',width:'400px',maxWidth:'calc(100% - 24px)',boxSizing:'border-box',maxHeight:'calc(100% - 24px)',overflowY:'auto'}}>
        <h3 style={{color:C.text,marginBottom:'15px',fontWeight:'700'}}>{'Выдать: '+showIssueToolModal.name}</h3>
        <FormErrorNotice message={issueToolData.saveError} onClose={() => setIssueToolData({...issueToolData, saveError: ''})} />
        <select aria-label="Мастер" value={issueToolData.masterName} onChange={e=>setIssueToolData({...issueToolData,masterName:e.target.value,saveError:''})} style={inp}><option value="">Выберите мастера</option>{masterProfiles.map(mp=><option key={mp.id} value={mp.fullName}>{mp.fullName}</option>)}</select>
        {masterProfiles.length === 0 && <p role="status" style={{color:C.text,fontSize:'13px',margin:'0 0 12px'}}>Нет доступных профилей мастеров. Проверьте, что профиль заполнен и доступен в текущей компании.</p>}
        <select aria-label="Объект" value={issueToolData.project} onChange={e=>setIssueToolData({...issueToolData,project:e.target.value})} style={inp}><option value="">Выберите объект</option>{projects.map(p=><option key={p.id} value={p.name}>{p.name}</option>)}</select>
        <select aria-label="Вид выдачи" value={issueToolData.issueType} onChange={e=>setIssueToolData({...issueToolData,issueType:e.target.value})} style={inp}><option value="Временно">Временно</option><option value="В счёт зарплаты">В счёт зарплаты</option></select>
        <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'10px'}}><SubmitButton disabled={!hasMaster} onClick={()=>issueTool(showIssueToolModal)} style={btnO}><Check size={14}/>Выдать</SubmitButton><button onClick={()=>setShowIssueToolModal(null)} style={btnG}>Отмена</button></div>
      </div>
    </div>
  );
}
