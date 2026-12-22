import React, { useState } from 'react';
import { API } from '../../api';
import { formatRub } from '../../utils/formatMoney';
import { projectPaymentIncomingAmount } from '../../utils/projectPaymentUtils';

export function creditsOf(payment, project) {
  return (payment.advanceCredits || []).filter(entry => Number(entry.projectId)===Number(project.id));
}

export const appliedCents = rows => rows.reduce((sum, row) => sum + Math.round(Number(row.amount)*100), 0);
const money = value => formatRub(Number(value));
const percent = rate => (rate/100).toLocaleString('ru-RU') + '%';
const uniqueKey = () => Array.from(window.crypto.getRandomValues(new Uint8Array(16)),
  b=>b.toString(16).padStart(2,'0')).join('');

export default function CustomerAdvanceCredit({ project, payments, acts, user, reload, inp, btn, openFile }) {
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const director = user?.role==='директор';
  if ((!director && user?.role!=='бухгалтер') || project.archived || user?.supportDataSession) return null;
  const company = Number(project.companyId ?? project.company_id);
  const entries = payments.flatMap(p=>creditsOf(p,project).map(e=>({...e,paymentId:p.id})));
  const candidates = acts.filter(d=>d.partySnapshot?.contractBasis?.documentId && d.partySnapshot.contractBasis.partySnapshotHash);
  const left = p => Math.round(projectPaymentIncomingAmount(p)*100)-appliedCents(creditsOf(p,project));
  const available = payments.filter(p=>Number(p.companyId)===company && p.id && !p.customerActDocumentId &&
    !p.expenseId && !p.ownExpenseId && !p.reversesId && !p.customerReceiptReversalId &&
    left(p)>0 && (director || creditsOf(p,project).length));
  const act = candidates.find(d=>Number(d.id)===Number(form?.documentId));
  const basis = act?.partySnapshot.contractBasis;
  const receipt = payments.find(p=>Number(p.id)===Number(form?.paymentId));
  const assigned = receipt && creditsOf(receipt,project)[0];
  const known = entries.find(e=>e.contractId===basis?.documentId)?.rateBps;
  const rateText = String(form?.rate||'').trim().replace(',','.');
  const rate = known || (/^\d{1,3}(\.\d{1,2})?$/.test(rateText) ? Math.round(Number(rateText)*100) : 0);
  const reverse = form?.reverseId;
  if (!candidates.length || (!form && !entries.length && !available.length && !done)) return null;

  function change(changes) {
    setError('');
    setDone('');
    setForm(changes ? {...form, result:null, checked:false, commandId:null, ...changes} : null);
  }
  async function send() {
    if (busy || !receipt || !basis || !rate || rate>10000 || (form.result && !form.checked)) return;
    setBusy(true);
    setError('');
    try {
      const params = {companyId:company,projectId:project.id,projectName:project.name,
        paymentId:receipt.id,workPackage:receipt.workPackage || '',documentId:act.id,
        snapshotHash:act.partySnapshotHash,contractId:basis.documentId,contractHash:basis.partySnapshotHash,
        rateBps:rate,...(reverse ? {reverseId:reverse} : {})};
      if (form.result) Object.assign(params,{preview:form.result.preview,confirmed:true,commandId:form.commandId});
      const response = await fetch(API+'/project-payments/advance-credit', {method:'POST',
        headers:{'Content-Type':'application/json','X-Company-Id':String(company),'X-Company-Mode':'company'},
        body:JSON.stringify(params)});
      const data=await response.json();
      if (!response.ok) {
        setError(typeof data.detail==='string' ? data.detail : 'Не удалось проверить зачёт.');
        if (response.status===409) setForm({...form,result:null,checked:false});
        return;
      }
      if (!form.result) {
        if (!data.preview) throw new Error();
        setForm({...form,result:data,commandId:uniqueKey()});
        return;
      }
      setDone(reverse?'Зачёт отменён. Поступление сохранено.':'Аванс зачтён. Сумма поступлений не изменилась.');
      setForm(null);
      try { await reload(); } catch { setError('Операция проведена. Обновите карточку.'); }
    } catch {
      setError('Не получен ответ сервера. Повторите тот же запрос.');
    } finally { setBusy(false); }
  }
  const result=form?.result;
  const control={...inp,display:'block',width:'100%',minWidth:0,margin:'4px 0'};
  return <div style={{marginTop:10,fontSize:13,overflowWrap:'anywhere'}}>
    {entries.map(e=>{
      const target=candidates.find(a=>a.id===e.documentId);
      return target && <div key={e.id} style={{marginBottom:8}}>
        КС-3 № {target.number||target.id}, платёж № {e.paymentId}. Зачтено {money(e.amount)} по ставке {percent(e.rateBps)}.{' '}
        {!form && <button type="button" style={btn} onClick={()=>change({...e,reverseId:e.id})}>Отменить зачёт</button>}
      </div>;
    })}
    {!form && !!available.length && <button type="button" style={btn} onClick={()=>change({})}>Зачесть аванс</button>}
    {form && <fieldset disabled={busy} style={{border:'1px solid #b6c5cc',borderRadius:8,padding:12,minWidth:0}}>
      <legend>{reverse?'Отмена зачёта':'Зачёт ранее полученного аванса'}</legend>
      {!reverse && !result && <>
        <label>Поступление от заказчика
          <select style={control} value={form.paymentId||''} onChange={e=>change({paymentId:e.target.value,documentId:'',rate:''})}>
            <option value="">Выберите платёж</option>
            {available.map(p=><option key={p.id} value={p.id}>№ {p.id} от {p.date} · доступно {money(left(p)/100)} · {p.note||'Без комментария'}</option>)}
          </select>
        </label>
        <label>Справка КС-3
          <select style={control} value={form.documentId||''} onChange={e=>change({documentId:e.target.value,rate:''})}>
            <option value="">Выберите справку и договор</option>
            {candidates.filter(d=>!assigned||assigned.contractId===d.partySnapshot.contractBasis.documentId).map(d=>
              <option key={d.id} value={d.id}>№ {d.number||d.id} · {money(d.amount)} · договор № {d.partySnapshot.contractBasis.number||d.partySnapshot.contractBasis.documentId}</option>)}
          </select>
        </label>
      </>}
      {basis && <p>Договор № {basis.number||basis.documentId} от {basis.date}, версия {basis.version}. КС-3 № {act.number||act.id}.
        {openFile && <> <button type="button" style={btn} onClick={()=>openFile(basis)}>Открыть договор</button></>}</p>}
      {known ? <p>Процент по договору {percent(known)}</p> : (!result && <label>Процент зачёта по подписанному договору
        <input style={control} inputMode="decimal" placeholder="Введите процент" value={form.rate||''} onChange={e=>change({rate:e.target.value})}/>
      </label>)}
      {form.rate && (!rate||rate>10000) && <p role="alert">Введите от 0,01 до 100% с точностью до двух знаков.</p>}
      {result && <>
        <p>Платёж № {result.paymentId} от {result.paymentDate} на {money(result.received)}. Ставка {percent(result.rateBps)} от суммы КС-3, лимит {money(result.limit)}.</p>
        <b>{reverse?'Снять зачёт':'Зачесть'} {money(Math.abs(Number(result.amount)))}</b>
        <p>Остаток по КС-3 изменится с {money(result.before)} до {money(result.after)}. Свободный аванс после операции составит {money(result.unallocated)}.</p>
        <label style={{display:'block',marginBottom:10}}><input type="checkbox" checked={!!form.checked}
          onChange={e=>setForm({...form,checked:e.target.checked})}/> Сверены платёж, договор, процент и КС-3</label>
      </>}
      <div style={{alignItems:'center',display:'flex',flexWrap:'wrap',gap:8}}>
        <button type="button" style={btn} disabled={!basis||!receipt||!rate||rate>10000||(!!result&&!form.checked)} onClick={send}>
          {busy?'Проверяем…':result?(reverse?'Подтвердить отмену':'Подтвердить зачёт'):(reverse?'Рассчитать отмену':'Рассчитать зачёт')}
        </button>
        <button type="button" style={btn} onClick={()=>change(null)}>Закрыть</button>
      </div>
    </fieldset>}
    {error && <p role="alert">{error}</p>}
    {done && <p role="status">{done}</p>}
  </div>;
}
