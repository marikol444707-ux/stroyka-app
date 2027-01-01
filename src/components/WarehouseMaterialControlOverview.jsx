import React from 'react';
import { Download, Eye, Printer } from 'lucide-react';
import AllProjectsMaterialProjectionReview from './AllProjectsMaterialProjectionReview';
import { formatRub } from '../utils/formatMoney';

const PROJECT_PAGE_SIZE = 20;
const materialAttention = summary => [
  ['Докупить', summary.toBuyRows, 'warning'],
  ['Проверить строки', summary.reviewRows, 'warning'],
  ['Ошибки плана', summary.invalidPlanRows, 'warning'],
  ['Норма выше сметы', summary.normOverEstimateRows, 'warning'],
  ['Норма без сметы', summary.normWithoutEstimateRows, 'warning'],
  ['Расход сверх контроля', summary.usedOverControlRows, 'danger'],
  ['Расход сверх сметы', summary.usedOverEstimateRows, 'danger'],
  ['Списано сверх выдачи', summary.usedWithoutIssueRows, 'danger'],
  ['Объём сверх контроля', summary.overRows, 'warning'],
  ['Вне сметы', summary.outsideRows, 'danger'],
  ['Ед. изм.', summary.mismatchRows, 'warning'],
  ['Расхождения', summary.stockMismatchRows, 'danger'],
].map(([label, rows, tone]) => ({label, count: rows?.length || 0, tone}));

export default function WarehouseMaterialControlOverview({
  C,
  badge,
  btnB,
  btnG,
  buildMaterialRequirementContent,
  card,
  exportToExcel,
  isFinanceRole,
  isMobile,
  isLeadership,
  canReviewSupplyRequests = true,
  materialControlSummaryForProject,
  materialReconciliationRows,
  parseSupplyItems,
  projects,
  setSelectedWarehouseProject,
  setWarehouseTab,
  showPreview,
  supplyRequests,
  visibleActiveProjects,
}) {
  const isFinanceUser = typeof isFinanceRole === 'function' ? isFinanceRole() : Boolean(isFinanceRole);
  const isLeadershipUser = typeof isLeadership === 'function' ? isLeadership() : Boolean(isLeadership);
  const [query, setQuery] = React.useState('');
  const [attentionOnly, setAttentionOnly] = React.useState(false);
  const [visibleLimit, setVisibleLimit] = React.useState(PROJECT_PAGE_SIZE);
  const searchRef = React.useRef(null);
  const activeProjects = visibleActiveProjects(projects);
  const entries = activeProjects.map(project => {
    const summary = materialControlSummaryForProject(project);
    const attention = materialAttention(summary);
    return {project, summary, attention, needsAttention: attention.some(item => item.count > 0)};
  });
  const unavailable = entries.find(entry => entry.summary.unavailable)?.summary;
  const queryKey = query.trim().toLocaleLowerCase('ru-RU');
  const numberQuery = queryKey.match(/^(?:[№#]\s*)?(\d+)$/)?.[1];
  const attentionCount = entries.filter(entry => entry.needsAttention).length;
  const matching = entries.filter(({project, needsAttention}) =>
    (!attentionOnly || needsAttention)
    && (!queryKey || String(project.name || '').toLocaleLowerCase('ru-RU').includes(queryKey)
      || (numberQuery && String(project.id ?? '') === numberQuery)));
  const visibleEntries = matching.slice(0, visibleLimit);
  const changeQuery = value => { setQuery(value); setVisibleLimit(PROJECT_PAGE_SIZE); };
  if (unavailable) return <section style={card}><h3>Контроль материалов по сметам</h3><p role="alert">Сверка материалов недоступна: {unavailable.error}</p></section>;

  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px',gap:'10px',flexWrap:'wrap'}}>
        <div>
          <h3 style={{color:C.text,margin:'0 0 4px',fontSize:'15px',fontWeight:'700'}}>Контроль материалов по сметам</h3>
          <p style={{color:C.textSec,margin:0,fontSize:'12px'}}>Один экран: план из активных смет, заявки, поставки, перемещения, выдача мастерам и списание по работам.</p>
        </div>
        <button onClick={()=>exportToExcel(activeProjects.flatMap(p=>materialReconciliationRows(p).map(r=>({Объект:p.name,Материал:r.name,Ед:r.displayUnit||r.unit,'План по смете':r.planQty,'Норма по работам':r.normPlanQty,'Контрольная потребность':r.controlPlanQty,'Норма выше сметы':r.normOverEstimateQty,'Расход сверх контроля':r.usedOverControlQty,'Строк сметы':r.planSourceCount||(r.planDetails||[]).length,'Строк норм':r.normSourceCount||(r.normDetails||[]).length,Разделы:(r.sections||[]).join('; '),'Работы-основания':(r.workRefs||[]).join('; '),Заявки:r.requested,'В пути':r.inTransit,Накладные:r.invoiceReceived,Поставки:r.supplyReceived,Перемещено:r.movedNet,'Всего получено':r.supplied,Выдано:r.issued,Списано:r.used,'У мастеров':r.masterBalance,Остаток:r.stock,'Расчётный остаток':r.expectedStock,'Расхождение склада':r.stockDiff,Докупить:r.toBuy,Статус:r.stockMismatch?'Расхождение склада':r.issued>0&&r.usedWithoutIssue>0?'Списано сверх выдачи':r.usedOverControlQty>0?'Расход сверх нормы':r.isOutsideEstimate?'Вне сметы':r.normOverEstimateQty>0?'Норма выше сметы':r.toBuy>0?'Докупить':r.shortage>0?'Закрывается':r.masterBalance>0?'У мастеров':r.over>0?'Сверх контроля':'Закрыто'}))),'Контроль_материалов')} style={btnG}><Download size={14}/>Excel</button>
      </div>
      <AllProjectsMaterialProjectionReview
        projects={activeProjects}
        projectIdentityCandidates={projects}
        materialReconciliationRows={materialReconciliationRows}
        supplyRequests={supplyRequests}
        parseSupplyItems={parseSupplyItems}
        C={C}
        isMobile={isMobile}
        canReviewSupplyRequests={canReviewSupplyRequests}
      />
      {activeProjects.length>0&&<div style={{display:'grid',gap:'8px',marginBottom:'12px',minWidth:0}}>
        <div style={{display:'flex',flexWrap:'wrap',alignItems:'flex-end',gap:'8px'}}>
          <label style={{flex:'1 1 220px',display:'grid',gap:'4px',minWidth:0,color:C.textSec,fontSize:'12px'}}>
            Поиск объекта по названию или номеру
            <input ref={searchRef} type="search" value={query} onChange={event=>changeQuery(event.target.value)} placeholder="Название или №"
              style={{width:'100%',boxSizing:'border-box',minHeight:44,padding:'8px 10px',border:'1px solid '+C.border,borderRadius:'8px',backgroundColor:C.bgWhite,color:C.text,fontSize:'16px'}}/>
          </label>
          {query&&<button type="button" onClick={()=>{changeQuery('');searchRef.current?.focus();}} style={{...btnG,minHeight:44}}>Очистить поиск</button>}
          <button type="button" aria-pressed={attentionOnly} onClick={()=>{setAttentionOnly(value=>!value);setVisibleLimit(PROJECT_PAGE_SIZE);}}
            style={{...btnG,minHeight:44,backgroundColor:attentionOnly?C.warningLight:C.bgWhite,border:'1px solid '+(attentionOnly?C.warningBorder:C.border),color:attentionOnly?C.warning:C.text}}>
            Требуют внимания ({attentionCount})
          </button>
        </div>
        <p role="status" style={{margin:0,color:C.textSec,fontSize:'12px'}}>Найдено {matching.length} из {activeProjects.length}. Показано {visibleEntries.length} из {matching.length}.</p>
      </div>}
      {visibleEntries.map(({project:p, summary:s, attention, needsAttention})=>{
        const borderColor=attention.some(item=>item.tone==='danger'&&item.count>0)?C.danger:needsAttention?C.warning:C.success;
        return(<div role="article" aria-label={'Материалы объекта '+p.name} key={p.id||p.name} style={{...card,padding:'14px',marginBottom:'10px',minWidth:0,borderLeft:'4px solid '+borderColor}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px',flexWrap:'wrap'}}>
          <div style={{flex:'1 1 240px',minWidth:0}}>
            <b style={{color:C.text,fontSize:'14px',overflowWrap:'anywhere'}}>{p.name}</b>{p.id!=null&&<span style={{color:C.textMuted,fontSize:'11px',marginLeft:6}}>№ {p.id}</span>}
            <div style={{display:'flex',gap:'6px',flexWrap:'wrap',marginTop:'6px'}}>
              <span style={badge(C.textSec,C.bgGray,C.border)}>{'План: '+s.planRows.length}</span>
              <span style={badge(C.success,C.successLight,C.successBorder)}>{'Поставлялось, позиций: '+s.suppliedRows.length}</span>
              {s.invoiceRows.length>0&&<span style={badge(C.info,C.infoLight,C.infoBorder)}>{'Накладные: '+s.invoiceRows.length}</span>}
              {s.deliveryRows.length>0&&<span style={badge(C.success,C.successLight,C.successBorder)}>{'Поставки: '+s.deliveryRows.length}</span>}
              {s.movedRows.length>0&&<span style={badge(C.info,C.infoLight,C.infoBorder)}>{'Перемещено, позиций: '+s.movedRows.length}</span>}
              {s.masterBalanceRows.length>0&&<span style={badge(C.info,C.infoLight,C.infoBorder)}>{'У мастеров: '+s.masterBalanceRows.length}</span>}
              {attention.filter(item=>item.count>0||item.label==='Докупить').map(({label,count,tone})=>{
                const color=count>0?C[tone]:C.success;
                const bg=count>0?C[tone+'Light']:C.successLight;
                const border=count>0?C[tone+'Border']:C.successBorder;
                return <span key={label} style={badge(color,bg,border)}>{label}: {count}</span>;
              })}
            </div>
            {(isFinanceUser||isLeadershipUser)&&<p style={{color:C.textMuted,margin:'6px 0 0',fontSize:'11px'}}>План материалов: {formatRub(s.planSum)} · Оприходовано: {formatRub(s.suppliedSum)}</p>}
          </div>
          <div style={{alignItems:'center',display:'flex',gap:'8px',flexWrap:'wrap',justifyContent:'flex-end'}}>
            <button onClick={()=>{setSelectedWarehouseProject(p.name);setWarehouseTab('objects');}} style={{...btnB,padding:'6px 10px',fontSize:'12px',minHeight:44}}><Eye size={13}/>Открыть</button>
            <button onClick={()=>showPreview(buildMaterialRequirementContent(p.name),'Потребность материалов — '+p.name)} style={{...btnG,padding:'6px 10px',fontSize:'12px',minHeight:44}}><Printer size={13}/>Печать</button>
          </div>
        </div>
      </div>);})}
      {visibleEntries.length<matching.length&&<button type="button" onClick={()=>setVisibleLimit(limit=>limit+PROJECT_PAGE_SIZE)} style={{...btnB,minHeight:44}}>Показать ещё ({Math.min(PROJECT_PAGE_SIZE,matching.length-visibleEntries.length)})</button>}
      {activeProjects.length===0&&<div style={{...card,padding:'30px',textAlign:'center',color:C.textMuted}}>Объектов нет</div>}
      {activeProjects.length>0&&matching.length===0&&<div style={{...card,padding:'20px',textAlign:'center',color:C.textMuted}}>{queryKey?'Нет объектов по заданным условиям. Измените поиск или фильтр.':'Нет объектов, требующих внимания.'}</div>}
    </div>
  );
}
