import React from 'react';
import { Bot, Plus, Search } from 'lucide-react';

const emptyGenerateEstimateForm = {
  description: '',
  projectId: '',
  projectName: '',
  pricelistId: '',
  area: '',
  name: '',
  version: '1.0',
  smetaType: 'Заказчик',
  workPackage: 'Основная',
  status: 'Активная',
};

export default function EstimatesListToolbar({
  C,
  btnB,
  btnO,
  inp,
  showForm,
  setShowForm,
  setGenerateForm,
  setShowGenerateEstimate,
  estimateSearch,
  setEstimateSearch,
  projectOptions = [],
  projectFilter = '',
  setProjectFilter = () => {},
  showLeadership = false,
  canActivate,
  canCreate,
}) {
  const allowActiveStatus = canActivate == null ? showLeadership : canActivate;
  return (
    <>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px',flexWrap:'wrap',gap:'10px'}}>
        <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>Сметы</b>
        {canCreate && <div className="section-actions" style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px'}}>
          <button
            onClick={() => {
              setGenerateForm({...emptyGenerateEstimateForm, status: allowActiveStatus ? 'Активная' : 'Черновик'});
              setShowGenerateEstimate(true);
            }}
            style={{...btnB,backgroundColor:'#10b981',color:'white',borderColor:'#059669'}}
          >
            <Bot size={16}/>Создать с ИИ
          </button>
          <button aria-expanded={Boolean(showForm)} onClick={() => setShowForm(!showForm)} style={btnO}>
            {showForm ? 'Скрыть форму' : <><Plus size={16}/>Новая смета</>}
          </button>
        </div>}
      </div>
      <div style={{marginBottom:'14px',display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(240px,1fr))',gap:'8px',alignItems:'center'}}>
        <select
          value={projectFilter||''}
          onChange={e=>setProjectFilter(e.target.value)}
          style={{...inp,marginBottom:0}}
          title="Фильтр смет по объекту"
        >
          <option value="">Все объекты</option>
          {projectOptions.map(projectName => (
            <option key={projectName} value={projectName}>{projectName}</option>
          ))}
        </select>
        <div style={{position:'relative'}}>
          <Search size={15} style={{position:'absolute',left:'12px',top:'50%',transform:'translateY(-50%)',color:C.textMuted}}/>
          <input
            aria-label="Поиск по позициям смет" placeholder="Поиск по позициям смет"
            value={estimateSearch||''}
            onChange={e=>setEstimateSearch(e.target.value)}
            style={{...inp,marginBottom:0,paddingLeft:'34px'}}
          />
        </div>
      </div>
    </>
  );
}
