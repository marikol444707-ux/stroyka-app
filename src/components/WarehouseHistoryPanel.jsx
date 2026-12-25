import {confirmedWriteoff} from '../features/warehouse/writeoffConfirmation';
import { askText } from '../utils/actionDialogs';
import React from 'react';
import { Download, Search } from 'lucide-react';

import { warehouseStamp, useCompanyZone } from '../utils/moscowTime';

export const incoming = item => (item.type === 'корректировка расхода по работе' && Number(item.quantity) < 0)
  || item.sourceType?.endsWith('_writeoff_reversal')
  || ['supply_delivery', 'material_return_user'].includes(item.sourceType)
  || /(?:^|:\s*)(?:приход(?:\s*\(поставка\))?|возврат от мастера)$/i.test(String(item.type || '').trim());

const movementLabel = item => item.sourceType === 'material_transfer' ? 'Выдача мастеру'
  : item.type === 'расход (работа мастера)' ? 'Списание на работу мастера' : item.type || 'движение';

export default function WarehouseHistoryPanel({
  history, API,refreshData,companyContext,user,
  listSearch,
  setListSearch,
  matchSearch,
  exportToExcel,
  C,
  btnG,
  tbl,
  tblH,
  tblC,
  badge,
  isMobile = false,
}) {
  const zone=useCompanyZone();
  const [pending,setPending]=React.useState(false);
  const [message,setMessage]=React.useState('');
  const companyId=companyContext?.selectedCompanyId;
  const role=companyContext?.selectedCompany?.role || user?.role;
  const writable=companyContext?.mode==='company' && Number(companyId)>0 &&
    !companyContext.loading && !companyContext.readOnly && !companyContext.error &&
    ['директор','кладовщик'].includes(role);
  const scope=React.useRef(null);
  const [confirmed,setConfirmed]=React.useState([]);
  React.useLayoutEffect(()=>{
    scope.current={busy:false};
    setPending(false);
    setMessage('');
    setConfirmed([]);
    return ()=>{scope.current=null;};
  },[companyId,user?.id,role,writable]);
  const reversed=new Set((history||[]).filter(h=>h.sourceType?.endsWith('_writeoff_reversal') &&
    Number(h.companyId)===Number(companyId)).map(h=>h.sourceId));
  const undo = item => writable && Number(item.companyId)===Number(companyId) &&
    ['project_writeoff','main_writeoff'].includes(item.sourceType) &&
    (reversed.has(item.id) || confirmed.includes(item.id) ? <span> · Отменено</span> :
      <button type="button" disabled={pending} style={btnG} onClick={async()=>{
        const operation=scope.current;
        if(!operation || operation.busy) return;
        operation.busy=true;
        setPending(true);
        setMessage('');
        try {
          const reason=(await askText('Причина отмены списания №'+item.id+' (до 40 символов)'))?.trim();
          if(!reason || scope.current!==operation) return;
          if(reason.length>40){setMessage('Сократите причину отмены до 40 символов.');return;}
          const res=await fetch(API+'/warehouse-main/writeoff',{method:'POST',headers:{'Content-Type':'application/json','X-Company-Id':String(companyId),'X-Company-Mode':'company'},
            body:JSON.stringify({reverseId:item.id,reason})});
          const result=await res.json();
          if(scope.current!==operation) return;
          if(!res.ok || !confirmedWriteoff(result) || result.historyId===Number(item.id)){
            setMessage(typeof result?.detail==='string'?result.detail:'Нет подтверждения отмены. Проверьте историю склада.');
            return;
          }
          const success='Списание отменено. Запись №'+result.historyId+'.';
          setConfirmed(prev=>[...prev,item.id]);
          setMessage(success);
          try { await refreshData(); }
          catch { if(scope.current===operation) setMessage(success+' Обновите историю склада.'); }
        } catch {
          if(scope.current===operation) setMessage('Обновите историю и проверьте результат операции.');
        } finally {
          operation.busy=false;
          if(scope.current===operation) setPending(false);
        }
      }}>Отменить списание</button>);

  const [visibleRows, setVisibleRows] = React.useState(isMobile ? 40 : 100);
  const [mobileTypeFilter, setMobileTypeFilter] = React.useState('all');
  const rowsStep = isMobile ? 40 : 100;
  const searchedRows = React.useMemo(
    () => (history || []).filter(item => matchSearch(listSearch, item.material, item.project, item.type, movementLabel(item))),
    [history, listSearch, matchSearch],
  );
  const rows = React.useMemo(() => (
    searchedRows.filter(item => {
      if (mobileTypeFilter === 'income') return incoming(item);
      if (mobileTypeFilter === 'outcome') return !incoming(item);
      return true;
    })
  ), [searchedRows, mobileTypeFilter]);
  const displayedRows = rows.slice(0, visibleRows);
  const hiddenRows = Math.max(0, rows.length - displayedRows.length);
  const mobileStats = React.useMemo(() => {
    const income = searchedRows.filter(item => incoming(item)).length;
    const outcome = searchedRows.length - income;
    const projects = new Set(searchedRows.map(item => item.project || 'Без объекта'));
    return { income, outcome, projects: projects.size };
  }, [searchedRows]);
  const mobileGroups = React.useMemo(() => {
    const grouped = new Map();
    displayedRows.forEach(item => {
      const project = item.project || 'Без объекта';
      if (!grouped.has(project)) grouped.set(project, []);
      grouped.get(project).push(item);
    });
    return Array.from(grouped.entries()).map(([project, items]) => ({
      project,
      items,
      income: items.filter(item => incoming(item)).length,
      outcome: items.filter(item => !incoming(item)).length,
    }));
  }, [displayedRows]);

  React.useEffect(() => {
    setVisibleRows(isMobile ? 40 : 100);
  }, [isMobile, listSearch, history?.length, mobileTypeFilter]);

  const typeFilterButton = (value, label, count) => (
    <button
      type="button"
      onClick={() => setMobileTypeFilter(value)}
      style={{
        border: '1.5px solid ' + (mobileTypeFilter === value ? C.accent : C.border),
        backgroundColor: mobileTypeFilter === value ? C.accent : C.bgWhite,
        color: mobileTypeFilter === value ? 'white' : C.text,
        borderRadius: '999px',
        padding: '8px 10px',
        fontSize: '12px',
        fontWeight: 800,
        minWidth: 0,
        display: 'inline-flex',
        justifyContent: 'center',
        gap: '6px',
      }}
    >
      {label}
      <span style={{opacity: 0.8}}>{count}</span>
    </button>
  );

  return (
    <>{message && <p role="status">{message}</p>}<div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px',flexWrap:'wrap',marginBottom:'15px'}}>
        <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>История движения</b>
        <button onClick={() => exportToExcel((history || []).map(item => ({
          Материал:item.material,
          Тип:movementLabel(item),
          Количество:item.quantity,
          Дата:warehouseStamp(item,zone),
          Проект:item.project,
          Кому:item.issuedTo||'',
          Ответственный:item.issuedBy||'',
        })), 'История_склада')} style={{...btnG,...(isMobile ? {width:'100%',justifyContent:'center'} : {})}}><Download size={14}/>Excel</button>
      </div>
      {isMobile ? (
        <div style={{display:'grid',gap:'10px'}}>
          <div style={{padding:'12px',borderRadius:'14px',backgroundColor:C.bgWhite,border:'1.5px solid '+C.border,display:'grid',gap:'10px'}}>
            <div className="grid-3-mobile-1" style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:'8px'}}>
              <div>
                <span style={{display:'block',color:C.textMuted,fontSize:'10px',fontWeight:800,textTransform:'uppercase'}}>Записей</span>
                <b style={{display:'block',color:C.text,fontSize:'15px'}}>{searchedRows.length}</b>
              </div>
              <div>
                <span style={{display:'block',color:C.textMuted,fontSize:'10px',fontWeight:800,textTransform:'uppercase'}}>Приход</span>
                <b style={{display:'block',color:C.success,fontSize:'15px'}}>{mobileStats.income}</b>
              </div>
              <div>
                <span style={{display:'block',color:C.textMuted,fontSize:'10px',fontWeight:800,textTransform:'uppercase'}}>Объекты</span>
                <b style={{display:'block',color:C.text,fontSize:'15px'}}>{mobileStats.projects}</b>
              </div>
            </div>
            {typeof setListSearch === 'function' && (
              <div style={{position:'relative'}}>
                <Search size={14} style={{position:'absolute',left:'11px',top:'50%',transform:'translateY(-50%)',color:C.textMuted}}/>
                <input
                  value={listSearch}
                  onChange={event => setListSearch(event.target.value)}
                  placeholder="Найти материал, объект или тип"
                  style={{
                    width:'100%',
                    border:'1.5px solid '+C.border,
                    borderRadius:'12px',
                    backgroundColor:C.bg,
                    color:C.text,
                    padding:'10px 12px 10px 34px',
                    fontSize:'13px',
                    outline:'none',
                  }}
                />
              </div>
            )}
            <div className="grid-3-mobile-1" style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:'8px'}}>
              {typeFilterButton('all', 'Все', searchedRows.length)}
              {typeFilterButton('income', 'Приход', mobileStats.income)}
              {typeFilterButton('outcome', 'Расход', mobileStats.outcome)}
            </div>
          </div>
          {mobileGroups.map((group, groupIndex) => (
            <details key={group.project} open={groupIndex === 0 || mobileGroups.length === 1} style={{border:'1.5px solid '+C.border,borderRadius:'14px',backgroundColor:C.bgWhite,overflow:'hidden'}}>
              <summary style={{listStyle:'none',padding:'12px',display:'grid',gap:'5px',cursor:'pointer'}}>
                <b style={{color:C.text,fontSize:'13px',lineHeight:1.25,overflowWrap:'anywhere'}}>{group.project}</b>
                <span style={{color:C.textMuted,fontSize:'11px'}}>
                  {group.items.length} движ. · приход {group.income} · расход {group.outcome}
                </span>
              </summary>
              <div style={{display:'grid',gap:'8px',padding:'0 10px 10px'}}>
                {group.items.map((item, index) => {
                  const isIncome = incoming(item);
                  return (
                    <div key={item.id || `${group.project}-${index}`} style={{padding:'10px',borderRadius:'11px',backgroundColor:C.bg,border:'1px solid '+C.border,display:'grid',gap:'8px'}}>
                      <div style={{display:'flex',justifyContent:'space-between',gap:'8px',alignItems:'flex-start'}}>
                        <b
                          title={item.material || 'Материал'}
                          style={{
                            color:C.text,
                            fontSize:'13px',
                            lineHeight:1.25,
                            minWidth:0,
                            overflow:'hidden',
                            display:'-webkit-box',
                            WebkitLineClamp:2,
                            WebkitBoxOrient:'vertical',
                          }}
                        >
                          {item.material || 'Материал'}
                        </b>
                        <span style={badge(isIncome?C.success:C.danger,isIncome?C.successLight:C.dangerLight,isIncome?C.successBorder:C.dangerBorder)}>{movementLabel(item)}</span>{undo(item)}
                      </div>
                      <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',fontSize:'12px',color:C.textSec}}>
                        <span><b style={{color:C.text}}>Кол-во:</b> {item.quantity || '—'}</span>
                        <span><b style={{color:C.text}}>Дата:</b> {warehouseStamp(item,zone)}</span>
                        {item.issuedTo && <span style={{gridColumn:'1 / -1',overflowWrap:'anywhere'}}><b style={{color:C.text}}>Кому:</b> {item.issuedTo}</span>}
                        <span style={{gridColumn:'1 / -1',overflowWrap:'anywhere'}}><b style={{color:C.text}}>Ответственный:</b> {item.issuedBy || '—'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </details>
          ))}
          {!rows.length && (
            <div style={{padding:'18px',borderRadius:'12px',backgroundColor:C.bgWhite,border:'1.5px solid '+C.border,color:C.textMuted,textAlign:'center'}}>
              {searchedRows.length ? 'По выбранному фильтру движений нет' : 'История пуста'}
            </div>
          )}
        </div>
      ) : (
      <table style={tbl}>
        <thead>
          <tr><th style={tblH}>Материал</th><th style={tblH}>Тип</th><th style={tblH}>Кол-во</th><th style={tblH}>Проект</th><th style={tblH}>Дата</th><th style={tblH}>Ответственный</th></tr>
        </thead>
        <tbody>
          {displayedRows.map((item, index) => (
            <tr key={index}>
              <td style={tblC}>{item.material}</td>
              <td style={tblC}><span style={badge(incoming(item)?C.success:C.danger,incoming(item)?C.successLight:C.dangerLight,incoming(item)?C.successBorder:C.dangerBorder)}>{movementLabel(item)}</span>{undo(item)}</td>
              <td style={tblC}>{item.quantity}</td>
              <td style={tblC}>{item.project}</td>
              <td style={tblC}>{warehouseStamp(item,zone)}</td>
              <td style={tblC}>{item.issuedBy || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      )}
      {hiddenRows > 0 && (
        <button
          type="button"
          onClick={() => setVisibleRows(limit => Math.min(rows.length, limit + rowsStep))}
          style={{...btnG, width:'100%', justifyContent:'center', marginTop:'10px'}}
        >
          Показать ещё {Math.min(hiddenRows, rowsStep)} записей
        </button>
      )}
    </div>
    </>
  );
}
