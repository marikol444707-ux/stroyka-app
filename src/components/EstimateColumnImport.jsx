import React from 'react';
import {columnLabels,initialMapping,mappedEstimate,readEstimateFile} from '../features/estimates/documentImport';

export default function EstimateColumnImport({API,companyId,onFileChange,disabled,onReset}) {
  const [table,setTable]=React.useState(null);
  const [mapping,setMapping]=React.useState(null);
  const [error,setError]=React.useState('');
  const [busy,setBusy]=React.useState(false);

  async function selectFile(event) {
    const file=event.target.files[0];
    event.target.value='';
    if (!file) return;
    onReset();
    setTable(null);
    setError('');
    setBusy(true);
    try {
      const data=await readEstimateFile(API,companyId,file,'columns');
      setMapping(initialMapping(data.rows));
      setTable({...data,file});
    } catch (e) {setError(e.message);}
    finally {setBusy(false);}
  }

  function update(next) {
    onReset();
    setError('');
    setMapping(next);
  }

  async function preview() {
    setBusy(true);
    setError('');
    try {
      const mappedData=mappedEstimate(table,mapping);
      await onFileChange({target:{files:[table.file],value:''},mappedData,previewOnly:true,companyId});
    } catch (e) {setError(e.message);}
    finally {setBusy(false);}
  }

  const samples=React.useMemo(()=>table ? Array.from({length:Math.max(...table.rows.map(r=>r.length))},
    (_,i)=>table.rows.slice(0,25).map(r=>r[i]).filter(Boolean).slice(0,2).join(' / ').slice(0,65)) : [],[table]);
  return <fieldset disabled={disabled || busy}>
    <legend>Импорт с выбором колонок</legend>
    <label>PDF с текстом, XML, GSFX, CSV или Excel
      <input type="file" accept=".pdf,.xml,.gsfx,.csv,.xlsx,.xlsm" onChange={selectFile}/>
    </label>
    {error && <p role="alert">{error}</p>}
    {table && <>
      <p>{table.file.name} · {table.rows.length} непустых строк. Выберите колонки по образцам. Для Excel используется активный лист.</p>
      <label>Первая позиция среди непустых строк
        <input type="number" min="1" max={table.rows.length} value={mapping.start||''}
          onChange={e=>update({...mapping,start:Number(e.target.value)})}/>
      </label>
      {columnLabels.map((label,i)=><div key={label}><label>{label}
        <select aria-label={label} value={mapping.columns[i]} onChange={e=>update({...mapping,
          columns:mapping.columns.map((old,n)=>n===i?Number(e.target.value):old)})}>
          <option value="-1">Не выбрано</option>
          {samples.map((value,n)=><option key={n} value={n}>{n+1}. {value}</option>)}
        </select>
      </label></div>)}
      <button type="button" onClick={preview}>Предпросмотр по колонкам</button>
    </>}
  </fieldset>;
}
