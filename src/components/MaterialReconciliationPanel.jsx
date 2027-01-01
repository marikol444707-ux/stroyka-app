import React from 'react';
import { Printer } from 'lucide-react';
import { formatMoney } from '../utils/formatMoney';

export default function MaterialReconciliationPanel(props) {
  const { project, card, materialControlSummaryForProject } = props;
  const summary = materialControlSummaryForProject(project);
  if (summary.unavailable) return <section style={card}><p role="alert">Сверка материалов недоступна: {summary.error}</p></section>;
  const scope = JSON.stringify([project?.companyId ?? project?.company_id ?? null,
    project?.projectId ?? project?.project_id ?? project?.id ?? null,
    project?.projectName || project?.name || '']);
  return <MaterialReconciliationContent key={scope} {...props} summary={summary}/>;
}

function MaterialReconciliationContent({
  project,
  options = {},
  C,
  card,
  btnB,
  tbl,
  tblH,
  tblC,
  badge,
  fmtMeasure,
  summary,
  materialControlStatus,
  renderMaterialAliasControls,
  renderMaterialSupplyAction,
  showPreview,
  buildMaterialRequirementContent,
  isFinanceRole,
  isLeadership,
  user,
}) {
  const projectName = project?.projectName || project?.name || '';
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 25;
  const title = options.title || '📊 Материалы: смета ↔ поставки ↔ склад';
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const searchRef = React.useRef(null);
  const queryKey = query.trim().toLocaleLowerCase('ru-RU');
  const matchedRows = queryKey ? summary.rows.filter(row => [
    row.name, row.displayUnit || row.unit, ...(row.sections || []), ...(row.workRefs || []), ...(row.aliases || []),
  ].some(value => String(value || '').toLocaleLowerCase('ru-RU').includes(queryKey))) : summary.rows;
  const pageCount = Math.max(1, Math.ceil(matchedRows.length / limit));
  const currentPage = Math.min(page, pageCount);
  React.useEffect(() => setPage(previous => Math.min(previous, pageCount)), [pageCount]);
  const start = (currentPage - 1) * limit;
  const visibleRows = matchedRows.slice(start, start + limit);
  const changeQuery = value => {
    setQuery(value);
    setPage(1);
  };
  const currentUser = user || {};
  const isFinanceUser = typeof isFinanceRole === 'function' ? isFinanceRole() : Boolean(isFinanceRole);
  const isLeadershipUser = typeof isLeadership === 'function' ? isLeadership() : Boolean(isLeadership);
  const showMoney = isFinanceUser || isLeadershipUser || ['кладовщик','снабженец','прораб','главный_инженер'].includes(currentUser.role);

  return (
    <div style={{...card,padding:'14px',marginBottom:'14px',backgroundColor:C.bgWhite,border:'1.5px solid '+C.accentBorder}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'8px',flexWrap:'wrap',marginBottom:'12px'}}>
        <div>
          <b style={{color:C.text,fontSize:'14px'}}>{title}</b>
          <p style={{color:C.textSec,fontSize:'11px',margin:'2px 0 0'}}>План из активных смет; факт из заявок, поставок, накладных, перемещений, выдач и списаний. Сводка по всему объекту.</p>
        </div>
        <button onClick={()=>showPreview(buildMaterialRequirementContent(projectName),'Потребность материалов — '+projectName)} style={{...btnB,fontSize:'12px',padding:'6px 12px'}}><Printer size={13}/>Печать</button>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(120px,1fr))',gap:'8px',marginBottom:'12px'}}>
        <div style={{padding:'10px',backgroundColor:C.bg,borderRadius:'8px',border:'1px solid '+C.border}}><p style={{color:C.textSec,fontSize:'10px',margin:'0 0 3px'}}>По смете</p><b style={{color:C.text,fontSize:'15px'}}>{summary.planRows.length}</b></div>
        <div style={{padding:'10px',backgroundColor:C.successLight,borderRadius:'8px',border:'1px solid '+C.successBorder}}><p style={{color:C.success,fontSize:'10px',margin:'0 0 3px'}}>Поставлялось</p><b style={{color:C.success,fontSize:'15px'}}>{summary.suppliedRows.length}</b></div>
        <div style={{padding:'10px',backgroundColor:summary.invoiceRows.length?C.infoLight:C.bg,borderRadius:'8px',border:'1px solid '+(summary.invoiceRows.length?C.infoBorder:C.border)}}><p style={{color:summary.invoiceRows.length?C.info:C.textSec,fontSize:'10px',margin:'0 0 3px'}}>Накладные</p><b style={{color:summary.invoiceRows.length?C.info:C.text,fontSize:'15px'}}>{summary.invoiceRows.length}</b></div>
        <div style={{padding:'10px',backgroundColor:summary.deliveryRows.length?C.successLight:C.bg,borderRadius:'8px',border:'1px solid '+(summary.deliveryRows.length?C.successBorder:C.border)}}><p style={{color:summary.deliveryRows.length?C.success:C.textSec,fontSize:'10px',margin:'0 0 3px'}}>Поставки</p><b style={{color:summary.deliveryRows.length?C.success:C.text,fontSize:'15px'}}>{summary.deliveryRows.length}</b></div>
        <div style={{padding:'10px',backgroundColor:summary.movedRows.length?C.infoLight:C.bg,borderRadius:'8px',border:'1px solid '+(summary.movedRows.length?C.infoBorder:C.border)}}><p style={{color:summary.movedRows.length?C.info:C.textSec,fontSize:'10px',margin:'0 0 3px'}}>Перемещения</p><b style={{color:summary.movedRows.length?C.info:C.text,fontSize:'15px'}}>{summary.movedRows.length}</b></div>
        <div style={{padding:'10px',backgroundColor:summary.masterBalanceRows.length?C.infoLight:C.bg,borderRadius:'8px',border:'1px solid '+(summary.masterBalanceRows.length?C.infoBorder:C.border)}}><p style={{color:summary.masterBalanceRows.length?C.info:C.textSec,fontSize:'10px',margin:'0 0 3px'}}>У мастеров</p><b style={{color:summary.masterBalanceRows.length?C.info:C.text,fontSize:'15px'}}>{summary.masterBalanceRows.length}</b></div>
        <div style={{padding:'10px',backgroundColor:summary.toBuyRows.length?C.warningLight:C.successLight,borderRadius:'8px',border:'1px solid '+(summary.toBuyRows.length?C.warningBorder:C.successBorder)}}><p style={{color:summary.toBuyRows.length?C.warning:C.success,fontSize:'10px',margin:'0 0 3px'}}>Докупить</p><b style={{color:summary.toBuyRows.length?C.warning:C.success,fontSize:'15px'}}>{summary.toBuyRows.length}</b></div>
        <div style={{padding:'10px',backgroundColor:summary.reviewRows.length?C.warningLight:C.bg,borderRadius:'8px',border:'1px solid '+(summary.reviewRows.length?C.warningBorder:C.border)}}><p style={{color:summary.reviewRows.length?C.warning:C.textSec,fontSize:'10px',margin:'0 0 3px'}}>Проверить</p><b style={{color:summary.reviewRows.length?C.warning:C.text,fontSize:'15px'}}>{summary.reviewRows.length}</b></div>
        <div style={{padding:'10px',backgroundColor:summary.outsideRows.length?C.dangerLight:C.bg,borderRadius:'8px',border:'1px solid '+(summary.outsideRows.length?C.dangerBorder:C.border)}}><p style={{color:summary.outsideRows.length?C.danger:C.textSec,fontSize:'10px',margin:'0 0 3px'}}>Вне сметы</p><b style={{color:summary.outsideRows.length?C.danger:C.text,fontSize:'15px'}}>{summary.outsideRows.length}</b></div>
        <div style={{padding:'10px',backgroundColor:summary.mismatchRows.length?C.warningLight:C.bg,borderRadius:'8px',border:'1px solid '+(summary.mismatchRows.length?C.warningBorder:C.border)}}><p style={{color:summary.mismatchRows.length?C.warning:C.textSec,fontSize:'10px',margin:'0 0 3px'}}>Ед. изм.</p><b style={{color:summary.mismatchRows.length?C.warning:C.text,fontSize:'15px'}}>{summary.mismatchRows.length}</b></div>
        <div style={{padding:'10px',backgroundColor:summary.stockMismatchRows.length?C.dangerLight:C.bg,borderRadius:'8px',border:'1px solid '+(summary.stockMismatchRows.length?C.dangerBorder:C.border)}}><p style={{color:summary.stockMismatchRows.length?C.danger:C.textSec,fontSize:'10px',margin:'0 0 3px'}}>Расхождения</p><b style={{color:summary.stockMismatchRows.length?C.danger:C.text,fontSize:'15px'}}>{summary.stockMismatchRows.length}</b></div>
        {showMoney&&<div style={{padding:'10px',backgroundColor:C.infoLight,borderRadius:'8px',border:'1px solid '+C.infoBorder}}><p style={{color:C.info,fontSize:'10px',margin:'0 0 3px'}}>План ₽</p><b style={{color:C.info,fontSize:'15px'}}>{formatMoney(Math.round(summary.planSum))}</b></div>}
      </div>
      {summary.rows.length>0&&<div style={{display:'grid',gap:'8px',marginBottom:'10px',minWidth:0}}>
        <div style={{display:'flex',gap:'8px',alignItems:'flex-end',flexWrap:'wrap'}}>
          <label style={{flex:'1 1 200px',minWidth:0,display:'grid',gap:'4px',color:C.textSec,fontSize:'12px'}}>
            Поиск материала, раздела или работы
            <input ref={searchRef} type="search" value={query} onChange={event=>changeQuery(event.target.value)}
              placeholder="Название, ед. изм., синоним" style={{width:'100%',boxSizing:'border-box',minHeight:44,padding:'8px 10px',border:'1px solid '+C.border,borderRadius:'8px',backgroundColor:C.bgWhite,color:C.text,fontSize:'16px'}}/>
          </label>
          {query&&<button type="button" onClick={()=>{changeQuery('');searchRef.current?.focus();}} style={{...btnB,minHeight:44}}>Очистить поиск</button>}
        </div>
        <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:'8px'}}>
          <p role="status" style={{margin:0,color:C.textSec,fontSize:'12px'}}>
            {queryKey&&('Найдено '+matchedRows.length+' из '+summary.rows.length+'. ')}
            {matchedRows.length>0&&('Показано '+(start+1)+'–'+(start+visibleRows.length)+' из '+matchedRows.length+'.')}
          </p>
          {pageCount>1&&<nav aria-label="Страницы контроля материалов" style={{display:'flex',alignItems:'center',gap:'6px',flexWrap:'wrap'}}>
            <button type="button" disabled={currentPage===1} onClick={()=>setPage(currentPage-1)} style={{...btnB,minHeight:44}}>Назад</button>
            <span style={{fontSize:'12px',color:C.textSec}}>Стр. {currentPage} из {pageCount}</span>
            <button type="button" disabled={currentPage===pageCount} onClick={()=>setPage(currentPage+1)} style={{...btnB,minHeight:44}}>Далее</button>
          </nav>}
        </div>
      </div>}
      {summary.rows.length===0?<p style={{color:C.textMuted,fontSize:'12px',textAlign:'center',padding:'14px'}}>Нет сметных материалов и движений по объекту.</p>:matchedRows.length===0?<p style={{color:C.textMuted,fontSize:'12px',textAlign:'center',padding:'14px'}}>По поиску ничего не найдено. Измените запрос или очистите поиск.</p>:<div role="region" aria-label="Таблица контроля материалов" tabIndex={0} style={{overflowX:'auto',maxWidth:'100%'}}>
        <table style={{...tbl,fontSize:'11px',minWidth:'1420px'}}><thead><tr><th style={tblH}>Материал</th><th style={tblH}>План</th><th style={tblH}>В заявках</th><th style={tblH}>В пути</th><th style={tblH}>Накладные</th><th style={tblH}>Поставки</th><th style={tblH}>Перемещено</th><th style={tblH}>Всего получено</th><th style={tblH}>Выдано</th><th style={tblH}>Списано</th><th style={tblH}>У мастеров</th><th style={tblH}>Остаток</th><th style={tblH}>Расчёт</th><th style={tblH}>Расх.</th><th style={tblH}>Докупить</th><th style={tblH}>Статус</th></tr></thead><tbody>
          {visibleRows.map(row=>{const status=materialControlStatus(row);const rowUnit=row.displayUnit||row.unit;return(<tr key={row.key}>
            <td style={tblC}><b style={{fontSize:'12px'}}>{row.name}</b>{row.planSourceCount>1&&<p style={{color:C.textMuted,fontSize:'10px',margin:'2px 0 0'}}>Сгруппировано из {row.planSourceCount} строк сметы</p>}{row.sections.length>0&&<p style={{color:C.textMuted,fontSize:'10px',margin:'2px 0 0'}}>{row.sections.slice(0,2).join(', ')}{row.sections.length>2?'…':''}</p>}{row.workRefs?.length>0&&<p style={{color:C.accent,fontSize:'10px',margin:'2px 0 0'}}>Работы: {row.workRefs.slice(0,2).join('; ')}{row.workRefs.length>2?'…':''}</p>}{row.aliases?.length>0&&<p style={{color:C.info,fontSize:'10px',margin:'2px 0 0'}}>Синонимы: {row.aliases.slice(0,2).join(', ')}{row.aliases.length>2?'…':''}</p>}{row.unitMismatch&&<p style={{color:C.warning,fontSize:'10px',margin:'2px 0 0'}}>⚠️ Разные единицы измерения</p>}{renderMaterialAliasControls(project,row)}</td>
            <td style={tblC}>{row.planQty>0?fmtMeasure(row.planQty,rowUnit):'—'}</td>
            <td style={{...tblC,color:row.requested>0?C.info:C.textMuted}}>{fmtMeasure(row.requested,rowUnit)}</td>
            <td style={{...tblC,color:row.inTransit>0?C.warning:C.textMuted}}>{fmtMeasure(row.inTransit,rowUnit)}</td>
            <td style={{...tblC,color:row.invoiceReceived>0?C.success:C.textMuted}}>{fmtMeasure(row.invoiceReceived,rowUnit)}</td>
            <td style={{...tblC,color:row.supplyReceived>0?C.success:C.textMuted}}>{fmtMeasure(row.supplyReceived,rowUnit)}</td>
            <td style={{...tblC,color:row.movedNet!==0?C.info:C.textMuted}}>{fmtMeasure(row.movedNet,rowUnit)}</td>
            <td style={{...tblC,color:row.supplied>=row.planQty&&row.planQty>0?C.success:C.text}}>{fmtMeasure(row.supplied,rowUnit)}</td>
            <td style={tblC}>{fmtMeasure(row.issued,rowUnit)}</td>
            <td style={tblC}>{fmtMeasure(row.used,rowUnit)}</td>
            <td style={{...tblC,color:row.masterBalance>0?C.info:C.textMuted}}>{fmtMeasure(row.masterBalance,rowUnit)}</td>
            <td style={{...tblC,fontWeight:'600',color:row.stock>0?C.success:C.textMuted}}>{fmtMeasure(row.stock,rowUnit)}</td>
            <td style={{...tblC,color:row.expectedStock>0?C.text:C.textMuted}}>{fmtMeasure(row.expectedStock,rowUnit)}</td>
            <td style={{...tblC,fontWeight:'700',color:row.stockMismatch?C.danger:C.success}}>{row.stockMismatch?fmtMeasure(row.stockDiff,rowUnit):'0'}</td>
            <td style={{...tblC,fontWeight:'700',color:row.toBuy>0?C.warning:C.success}}>{fmtMeasure(row.toBuy,rowUnit)}</td>
            <td style={tblC}><span style={badge(status.color,status.bg,status.border)}>{status.label}{row.stockMismatch?' · '+fmtMeasure(row.stockDiff,rowUnit):row.toBuy>0?' · '+fmtMeasure(row.toBuy,rowUnit):row.shortage>0?' · '+fmtMeasure(row.shortage,rowUnit):row.masterBalance>0?' · '+fmtMeasure(row.masterBalance,rowUnit):''}</span>{renderMaterialSupplyAction(project,row)}</td>
          </tr>);})}
        </tbody></table>
      </div>}
    </div>
  );
}
