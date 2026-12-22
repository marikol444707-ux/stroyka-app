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
  return (
    <div style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',display:'flex',justifyContent:'center',alignItems:'center',zIndex:1500}}>
      <div style={{...card,padding:'30px',width:'400px'}}>
        <h3 style={{color:C.text,marginBottom:'15px',fontWeight:'700'}}>{'Выдать: '+showIssueToolModal.name}</h3>
        <FormErrorNotice message={issueToolData.saveError} onClose={() => setIssueToolData({...issueToolData, saveError: ''})} />
        <select value={issueToolData.masterName} onChange={e=>setIssueToolData({...issueToolData,masterName:e.target.value,saveError:''})} style={inp}><option value="">Выберите мастера</option>{masterProfiles.map(mp=><option key={mp.id} value={mp.fullName}>{mp.fullName}</option>)}</select>
        <select value={issueToolData.project} onChange={e=>setIssueToolData({...issueToolData,project:e.target.value})} style={inp}><option value="">Выберите объект</option>{projects.map(p=><option key={p.id} value={p.name}>{p.name}</option>)}</select>
        <select value={issueToolData.issueType} onChange={e=>setIssueToolData({...issueToolData,issueType:e.target.value})} style={inp}><option value="Временно">Временно</option><option value="В счёт зарплаты">В счёт зарплаты</option></select>
        <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'10px'}}><SubmitButton onClick={()=>issueTool(showIssueToolModal)} style={btnO}><Check size={14}/>Выдать</SubmitButton><button onClick={()=>setShowIssueToolModal(null)} style={btnG}>Отмена</button></div>
      </div>
    </div>
  );
}
