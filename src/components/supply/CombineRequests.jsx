import React, { useState } from 'react';
import { SUPPLIER_CATEGORIES } from '../../constants/catalogs';

const fields = ['projectId', 'project', 'category', 'workPackage', 'deliveryAddress'];

export default function CombineRequests({ requests, companyId, refreshData, API, card, btnO }) {
  const [category,setCategory] = useState('');
  const [ids, setIds] = useState([]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const rows = requests.filter(row => row.status === 'Новая' && row.projectId
    && Number(row.companyId) === Number(companyId)
    && ['мастер', 'бригадир', 'субподрядчик'].includes(row.requestedByRole));
  const selected = rows.filter(row => ids.includes(row.id));
  const matches = row => !selected.length || fields.every(key => row[key] === selected[0][key]);

  async function combine() {
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch(API + '/supply-requests/combine', {
        method:'POST',
        headers:{'Content-Type':'application/json', 'X-Company-Id':String(companyId), 'X-Company-Mode':'company'},
        body:JSON.stringify({companyId:Number(companyId), requestIds:selected.map(row => row.id),
          ...(!selected[0]?.category?.trim() && category ? {category} : {})}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || 'Проверьте состав заявок');
      setIds([]);
      setCategory('');
      setNotice('Создана заявка №' + result.id + '. Проверьте её и подтвердите. Исходные заявки отменены.');
      try { await refreshData(); } catch { setNotice('Заявка №' + result.id + ' создана. Обновите страницу.'); }
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    {notice && <p role="status">{notice}</p>}
    {rows.length > 1 && <section style={{...card, padding:14, marginBottom:12}}>
      <strong>Общая заявка мастеров</strong>
      <p>Выберите один объект, раздел, категорию и адрес доставки. Исходные заявки будут отменены.</p>
      {rows.map(row => <label key={row.id} style={{display:'flex', alignItems:'center', gap:8, minHeight:44}}>
        <input type="checkbox" aria-label={'Заявка №'+row.id} checked={ids.includes(row.id)}
          disabled={busy || (!ids.includes(row.id) && (!matches(row) || selected.length >= 100))}
          onChange={e => {setCategory('');setIds(e.target.checked ? [...ids,row.id] : ids.filter(id => id !== row.id));}} />
        {['№'+row.id, row.project, row.workPackage, row.category, row.deliveryAddress, row.createdBy, row.materialName].filter(Boolean).join(' · ')}
      </label>)}
      {selected.length >= 2 && !selected[0].category?.trim() && <label style={{display:'block',margin:'12px 0'}}>
        Категория поставщиков
        <select aria-label="Категория поставщиков" disabled={busy} value={category} onChange={e=>setCategory(e.target.value)}>
          <option value="">Без категории — запросить КП вручную</option>
          {SUPPLIER_CATEGORIES.map(value=><option key={value}>{value}</option>)}
        </select>
        <small style={{display:'block'}}>После утверждения запрос КП получат активные поставщики выбранной категории.</small>
      </label>}
      <button type="button" style={{...btnO,minHeight:44}} onClick={combine}
        disabled={busy || selected.length < 2 || !selected.every(matches)}>Объединить ({selected.length})</button>
    </section>}
  </>;
}
