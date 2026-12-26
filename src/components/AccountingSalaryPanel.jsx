import { readRubleInput } from '../utils/paymentMoney';
import SubmitButton from './common/SubmitButton';
import { confirmAction, promptAction } from '../utils/actionDialogs';
import {signedPiecework,contractorRole} from '../utils/signedPiecework';
import ReceiptDownload from '../features/payments/ReceiptDownload';
import RegistryExcel from './RegistryExcel';
import React, {useEffect, useState} from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { API } from '../api';
import NpdReceipt, {isNpd, completeReceipt} from '../features/payments/NpdReceipt';
import { formatRub } from '../utils/formatMoney';
import { confirmedHoursForStaff } from '../utils/payrollUtils';
import { daysInMonthFor } from '../utils/appRuntimeUtils';
import { uniqueAccrualTotal } from '../utils/performerDebt';
import { staffIsFired } from '../features/personnel/staffLifecycle';

const formerStaff = row => staffIsFired(row) || row.status === 'Архив';

function FormerStaffPayments({company, month, staff, payments, matchSearch, search, C, card}) {
  // The salary-payment registry is scoped on the server. Require the corresponding
  // staff record in the currently selected company, never match by display name.
  if (!(Number.isSafeInteger(company) && company > 0)) return null;
  const people = new Map((staff || [])
    .filter(row => Number(row.companyId) === company && formerStaff(row)
      && Number.isSafeInteger(Number(row.id)) && Number(row.id) > 0)
    .map(row => [Number(row.id), row]));
  const seen = new Set();
  const rows = (payments || []).flatMap(payment => {
    const person = people.get(Number(payment.staffId));
    const id = Number(payment.id);
    if (!person || payment.month !== month
        || (payment.companyId != null && Number(payment.companyId) !== company)
        || !Number.isSafeInteger(id) || id <= 0 || seen.has(id)
        || typeof payment.amount !== 'number' || !Number.isFinite(payment.amount) || payment.amount < 0
        || !matchSearch(search, person.name, person.role, payment.staffName)) return [];
    seen.add(id);
    return [{payment, person, id}];
  });
  if (!rows.length) return null;
  return <section aria-label="Записанные выплаты бывшим сотрудникам"
    style={{...card, padding:14, marginBottom:14}}>
    <h3 style={{fontSize:14, margin:'0 0 6px'}}>Записанные выплаты бывшим сотрудникам · {month}</h3>
    <p style={{color:C.textSec, fontSize:12, margin:'0 0 10px'}}>
      История за выбранный расчётный месяц. Эти суммы не начисляются повторно.
    </p>
    {rows.map(({payment,person,id}) => <div key={id}
      style={{display:'flex',flexWrap:'wrap',justifyContent:'space-between',gap:8,
        padding:'8px 0',borderBottom:'1px solid '+C.border,overflowWrap:'anywhere'}}>
      <div style={{minWidth:0}}>
        <b>{payment.staffName || person.name}</b>
        <div style={{fontSize:12,color:C.textSec}}>Выплата №{id} · {payment.paidDate || 'Дата не указана'}</div>
      </div>
      <b style={{color:C.success}}>{formatRub(payment.amount)}</b>
    </div>)}
  </section>;
}

function SalaryField({value,revision,onSave,label,style,onDirty}) {
  const [draft,setDraft]=useState(null);
  const [busy,setBusy]=useState(false);
  return <input aria-label={label} type="text" inputMode="decimal" style={style}
    value={draft?.text ?? (value || '')} disabled={busy} placeholder="0"
    onChange={event=>{
      onDirty(true);
      setDraft({text:event.target.value,revision:draft?.revision ?? revision});
    }}
    onKeyDown={event=>{if(event.key==='Enter') event.currentTarget.blur();}}
    onBlur={async event=>{
      if(!draft || busy) return;
      const amount = readRubleInput(draft.text || 0);
      if(amount === null) {window.alert('Введите неотрицательную сумму в рублях и копейках');return;}
      if(amount===value) {setDraft(null);onDirty(false);return;}
      setBusy(true);
      try {if(await onSave(amount,draft.revision)) {setDraft(null);onDirty(false);}}
      finally {setBusy(false);}
    }} />;
}

export default function AccountingSalaryPanel({
  companyContext = {},
  C,
  card,
  inp,
  btnG,
  btnO,
  btnR,
  tbl,
  tblH,
  tblC,
  salaryMonth,
  setSalaryMonth,
  listSearch,
  setListSearch,
  salaryEdits,
  payrollExtras,
  piecework,
  interimActs,
  timesheet = {},
  daysInMonth = [],
  tools,
  staff,
  matchSearch,
  setSalaryEdit,
  salaryPayments,
  setSalaryPayments,
  paySalary, uploadPhoto,
  setPayrollExtra,
}) {
  const company = companyContext.mode === 'company' ? Number(companyContext.selectedCompanyId) : 0;
  const [receipts,setReceipts]=useState({});
  const [drafts,setDrafts]=useState({});
  useEffect(()=>{setDrafts({});},[company,salaryMonth]);
  const markDraft=(id,field,dirty)=>setDrafts(prev=>({...prev,[id+field]:dirty}));
  const [toolState, setToolState] = useState(null);
  const [toolError, setToolError] = useState('');
  const [reloadTools, setReloadTools] = useState(0);
  useEffect(() => {
    let active = true;
    setToolState(null); setToolError('');
    if (!company) return () => {active = false;};
    fetch(API + '/salary-tool-deductions?month=' + encodeURIComponent(salaryMonth), {
      headers: {'X-Company-Id': String(company), 'X-Company-Mode':'company'},
    }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw Error(result.detail || 'Не удалось загрузить удержания');
      if (result.companyId !== company || result.month !== salaryMonth || !Array.isArray(result.rows)) throw Error('Ответ не соответствует компании и месяцу');
      if (active) setToolState(result);
    }).catch(e => {if (active) setToolError(e.message);});
    return () => {active = false;};
  }, [company, salaryMonth, salaryPayments, reloadTools]);
  if(salaryEdits===null) return <p role="status">Нет подтверждённых данных о премиях и удержаниях. Дождитесь загрузки или обновите страницу перед расчётом.</p>;
  const stateCurrent = toolState?.companyId === company && toolState?.month === salaryMonth;
  const monthStr = salaryMonth;
  const ledger=signedPiecework(company,staff,interimActs,piecework,monthStr);
  const edits = (salaryEdits || {})[monthStr] || {};
  const {items: extras = [], revision: extrasRevision = 0} = payrollExtras?.[monthStr] || {};
  const addExtra = () => promptAction({
    title: 'Прочие затраты по ФОТ · ' + monthStr,
    fields: [
      {name: 'name', label: 'Статья затрат', required: true},
      {name: 'amount', label: 'Сумма, ₽', required: true},
    ],
    onSubmit: async values => {
      const name = values.name.trim();
      const raw = values.amount.trim();
      if (name.length > 240) return 'Сократите название статьи до 240 символов.';
      const amount = Number(raw.replace(/\s/g, '').replace(',', '.'));
      if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/.test(raw)
          || amount <= 0 || amount > 1e12) {
        return 'Введите сумму больше нуля с точностью до копеек, например 1 250,50.';
      }
      const next = [...extras, {id: Date.now(), name, amount}];
      if (!await setPayrollExtra(monthStr, next, extrasRevision)) {
        return 'Сохранение не подтверждено. Сверьте список за месяц перед повторным вводом.';
      }
    },
  });
  const removeExtra = async extra => {
    if (!await confirmAction('Удалить статью «' + extra.name + '» на ' + formatRub(extra.amount) + '?')) return;
    await setPayrollExtra(monthStr, extras.filter(item => item.id !== extra.id), extrasRevision);
  };
  const normalizePayType = value => {
    const text = String(value || '').trim().toLowerCase();
    if (['сдельно', 'сдельная', 'сдельщик', 'subcontract', 'piecework'].includes(text)) return 'piecework';
    if (['почасово', 'часовая', 'hourly'].includes(text)) return 'hourly';
    return 'salary';
  };

  const buildRow = staffRow => {
    const pieceworkRows = ledger.journal.filter(row => Number(row.staffId) === Number(staffRow.id));
    const acts = ledger.rows.filter(row => row.staffId === Number(staffRow.id));
    const remaining = acts.reduce((s,a)=>s+a.remaining,0);
    const salary = Number(staffRow.salary || 0);
    const payTypeKind = contractorRole(staffRow) && !salary ? 'piecework' : normalizePayType(staffRow.payType);
    const monthDays = daysInMonthFor(monthStr);
    const confirmedHours = confirmedHoursForStaff(staffRow.id, timesheet, monthDays, monthStr);
    const hourlyBase = Math.round(salary * confirmedHours * 100) / 100;
    const uniqueJournal = uniqueAccrualTotal(pieceworkRows.map(row => ({
      basis: row.workJournalId ? ('journal:' + row.workJournalId) : ('piecework:' + row.id),
      amount: row.total,
    })));
    const uniqueActs = uniqueAccrualTotal(acts.map(row => ({ basis: 'act:' + row.actId, amount: row.total })));
    const baseRaw = payTypeKind === 'piecework' ? uniqueJournal
      : (payTypeKind === 'salary' ? salary : hourlyBase + uniqueJournal);
    const editRow = edits[staffRow.id] || {};
    const bonus = Number(editRow.bonus || 0);
    const toolSnapshot = stateCurrent ? toolState.rows.find(r => Number(r.staffId) === Number(staffRow.id)) : null;
    const toolHold = Number(toolSnapshot?.amount || 0);
    const deductExtra = Number(editRow.deduct || 0);
    const accrued = baseRaw + bonus - deductExtra;
    const ndfl = Math.max(0, Math.round(accrued * 0.13));
    const insurance = Math.max(0, Math.round((baseRaw + bonus) * 0.302));
    const net = Number((accrued - ndfl - toolHold).toFixed(2));
    return {
      id: staffRow.id,
      name: staffRow.name || (staffRow.lastName || '') + ' ' + (staffRow.firstName || ''),
      role: staffRow.role || '—',
      payType: staffRow.payType || '—',
      payTypeKind,
      employmentType: staffRow.employmentType || '',
      salary,
      confirmedHours,
      pwSum: uniqueJournal, actAmount: uniqueActs, remaining, acts,
      base: baseRaw,
      bonus,
      toolHold,
      expectedToolState: toolSnapshot?.state,
      companyId: company,
      deductExtra,
      accrued,
      ndfl,
      insurance,
      net,
    };
  };

  const allStaff = (staff || [])
    .filter(staffRow => !company || staffRow.companyId==null || Number(staffRow.companyId)===company)
    .filter(staffRow => !formerStaff(staffRow))
    .filter(staffRow => matchSearch(listSearch, staffRow.name, staffRow.role));

  const staffRows = allStaff.filter(row=>!contractorRole(row) &&
    normalizePayType(row.payType)!=='piecework' && !['Субподряд','ГПХ'].includes(row.employmentType)).map(buildRow);

  const sdelRows = allStaff.filter(staffRow => !staffRows.some(row => row.id === staffRow.id)).map(buildRow);
  const sumOf = (rows, key) => rows.reduce((sum, row) => sum + (row[key] || 0), 0);
  const allRows = [...staffRows, ...sdelRows];
  const actAccrued = sumOf(allRows,'actAmount');
  const grandAccrued = sumOf(allRows, 'accrued') + actAccrued;
  const grandNdfl = sumOf(allRows, 'ndfl');
  const grandIns = sumOf(allRows, 'insurance');
  const grandNet = sumOf(allRows, 'net');
  const grandExtras = extras.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const grandTotalExpense = grandAccrued + grandIns + grandExtras;

  const renderTable = (rows, title) => (
    <div style={{ marginBottom: '18px' }}>
      <b style={{ color: C.text, fontSize: '13px', display: 'block', marginBottom: '8px' }}>{title} ({rows.length})</b>
      {rows.length === 0 ? (
        <p style={{ color: C.textMuted, fontSize: '12px' }}>Нет</p>
      ) : (
        <div style={{ ...card, padding: 0, overflow: 'auto' }}>
          <table style={tbl}>
            <thead>
              <tr>
                <th style={tblH}>ФИО</th>
                <th style={tblH}>Должность</th>
                <th style={tblH}>Оклад</th>
                <th style={tblH}>Сдельные</th>
                <th style={tblH}>Премия</th>
                <th style={tblH}>Удерж.</th>
                <th style={tblH}>Начисл.</th>
                <th style={tblH}>НДФЛ</th>
                <th style={tblH}>Страх.30.2%</th>
                <th style={tblH}>На руки</th>
                <th style={tblH}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.id}>
                  <td style={tblC}><b style={{ fontSize: '12px' }}>{row.name}</b></td>
                  <td style={tblC}>{row.role}</td>
                  <td style={tblC}>{row.salary ? formatRub(row.salary) : '—'}</td>
                  <td style={tblC}>{row.pwSum + row.actAmount > 0 ? formatRub(row.pwSum+row.actAmount) : '—'}</td>
                  <td style={tblC}>
                    <SalaryField key={[company,monthStr,row.id,'bonus'].join('/')} label={'Премия · '+row.name}
                      value={row.bonus} revision={edits[row.id]?.bonusRevision||0}
                      onDirty={dirty=>markDraft(row.id,'bonus',dirty)}
                      onSave={(sum,revision)=>setSalaryEdit(monthStr,row.id,'bonus',sum,revision)}
                      style={{ ...inp, marginBottom: 0, width: '80px', fontSize: '11px', padding: '3px 6px' }}
                    />
                  </td>
                  <td style={{ ...tblC, color: row.toolHold > 0 ? C.warning : undefined }}>
                    {(row.toolHold > 0 ? '-' + formatRub(row.toolHold) + ' (инстр.) ' : '')}
                    <SalaryField key={[company,monthStr,row.id,'deduct'].join('/')} label={'Удержание · '+row.name}
                      value={row.deductExtra} revision={edits[row.id]?.deductRevision||0}
                      onDirty={dirty=>markDraft(row.id,'deduct',dirty)}
                      onSave={(sum,revision)=>setSalaryEdit(monthStr,row.id,'deduct',sum,revision)}
                      style={{ ...inp, marginBottom: 0, width: '70px', fontSize: '11px', padding: '3px 6px' }}
                    />
                  </td>
                  <td style={{ ...tblC, fontWeight: '600' }}>{formatRub(row.accrued+row.actAmount)}
                    {!!row.acts.length && <small style={{display:'block'}}>В том числе по актам № {row.acts.map(a=>a.actId).join(', ')} — {formatRub(row.actAmount)}</small>}
                  </td>
                  <td style={{ ...tblC, color: C.info }}>{formatRub(row.ndfl)}</td>
                  <td style={{ ...tblC, color: C.warning, fontSize: '11px' }}>{formatRub(row.insurance)}</td>
                  <td style={{ ...tblC, fontWeight: '700', color: C.success }}>{formatRub(row.net)}</td>
                  <td style={tblC}>
                    {(() => {
                      const payment = (salaryPayments || []).find(item => Number(item.staffId) === Number(row.id) && item.month === monthStr);
                      if (payment) {
                        return (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <span style={{ color: C.success, fontSize: '11px', fontWeight: '700' }}>✓ {formatRub(payment.amount)}</span>
                            {payment.npdReceipt && <span>Чек НПД № {payment.npdReceipt.number} от {payment.npdReceipt.date}</span>}
                            <ReceiptDownload companyId={company} receipt={payment.npdReceipt}/>
                            <button aria-label="Удалить платёж" title="Удалить платёж"
                              onClick={async () => {
                                if (!(await confirmAction('Отменить выплату?'))) return;
                                const response = await fetch(API + '/salary-payments/' + payment.id, { method: 'DELETE' });
                                if (!response.ok) {const result = await response.json().catch(() => ({})); alert(result.detail || 'Отмена выплаты не выполнена'); return;}
                                const refreshed = await fetch(API + '/salary-payments').then(response => response.json());
                                setSalaryPayments(Array.isArray(refreshed) ? refreshed : []);
                              }}
                              style={{ ...btnR, padding: '2px 5px' }}
                            >
                              <Trash2 size={10} />
                            </button>
                          </span>
                        );
                      }
                      const key=[company,monthStr,row.id].join(':');
                      const required=isNpd(row) && row.net>0;
                      const receipt=required ? receipts[key] : undefined;
                      return (
                        <>
                        {required && <NpdReceipt key={key} companyId={company} upload={uploadPhoto} value={receipt}
                          onChange={value=>setReceipts(prev=>({...prev,[key]:value}))}/>}
                        <SubmitButton disabled={drafts[row.id+'bonus'] || drafts[row.id+'deduct'] || (required && !completeReceipt(receipt)) || !row.expectedToolState || row.net < 0 || (row.net === 0 && !row.toolHold)} onClick={() => paySalary(required ? {...row,npdReceipt:receipt} : row, monthStr)} style={{ ...btnO, padding: '3px 8px', fontSize: '10px' }}>
                          {row.net===0 && row.toolHold>0 ? 'Зачесть удержание' : 'Выплатить'}
                        </SubmitButton></>
                      );
                    })()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  return (
    <div>
      {!stateCurrent && <p role="alert">{toolError || (company ? 'Удержания за инструмент загружаются. Выплата доступна после сверки.' : 'Для выплаты выберите одну компанию.')}</p>}
      <button style={btnG} onClick={() => setReloadTools(n => n + 1)}>Обновить удержания за инструмент</button>
      <p>Распределение по месяцам задаётся в «Закрытие → Инструмент в счёт оплаты». Выплаченные суммы сохраняются отдельно.</p>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', flexWrap: 'wrap', gap: '8px' }}>
        <b style={{ color: C.text, fontSize: '15px', fontWeight: '700' }}>👥 Зарплата по сотрудникам</b>
        <RegistryExcel style={btnG} title={'Зарплата ' + salaryMonth} moneyFrom={3} disabled={!stateCurrent || !allRows.length}
          columns={['Сотрудник','Должность','Вид оплаты','База, ₽','Премия, ₽','Прочие удержания, ₽','Начислено, ₽','НДФЛ, ₽','Инструмент, ₽','К выплате, ₽','В т. ч. по актам, ₽','Остаток по актам, ₽']}
          rows={() => allRows.map(r => [r.name,r.role,r.payType,r.base,r.bonus,r.deductExtra,r.accrued+r.actAmount,r.ndfl,r.toolHold,r.net,r.actAmount,r.remaining])}/>
        <div style={{flexWrap:'wrap', display: 'flex', gap: '8px', alignItems: 'center' }}>
          <button aria-label="Предыдущий месяц" title="Предыдущий месяц" onClick={() => { const d = new Date(salaryMonth + '-01'); d.setMonth(d.getMonth() - 1); setSalaryMonth(d.toISOString().slice(0, 7)); }} style={{ ...btnG, padding: '5px 10px' }}>‹</button>
          <input type='month' value={salaryMonth} onChange={e => setSalaryMonth(e.target.value)} style={{ ...inp, marginBottom: 0, width: 'auto', padding: '5px 8px', fontSize: '12px' }} />
          <button aria-label="Следующий месяц" title="Следующий месяц" onClick={() => { const d = new Date(salaryMonth + '-01'); d.setMonth(d.getMonth() + 1); setSalaryMonth(d.toISOString().slice(0, 7)); }} style={{ ...btnG, padding: '5px 10px' }}>›</button>
        </div>
      </div>
      <div style={{ ...card, padding: '10px 14px', marginBottom: '12px', backgroundColor: C.infoLight, border: '1.5px solid ' + C.infoBorder, fontSize: '11px', color: C.info }}>
        ℹ️ <b>Формулы:</b> Начислено = Оклад + Сдельные + Премия − Удержания. НДФЛ 13%. Страховые (от начислено): ПФР 22% + ФСС 2.9% + ОМС 5.1% + Травм 0.2% = <b>30.2%</b>. На руки = Начислено − НДФЛ − подтверждённое удержание за инструмент.
      </div>
      <div style={{ position: 'relative', marginBottom: '12px' }}>
        <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: C.textMuted }} />
        <input placeholder='🔍 Поиск сотрудника' value={listSearch} onChange={e => setListSearch(e.target.value)} style={{ ...inp, marginBottom: 0, paddingLeft: '32px', fontSize: '12px' }} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '10px', marginBottom: '14px' }}>
        <div style={{ ...card, padding: '12px', backgroundColor: C.bg }}><p style={{ color: C.textSec, fontSize: '11px', margin: '0 0 4px' }}>Начислено</p><b style={{ color: C.text, fontSize: '15px' }}>{formatRub(grandAccrued)}</b></div>
        <div style={{ ...card, padding: '12px', backgroundColor: C.infoLight }}><p style={{ color: C.info, fontSize: '11px', margin: '0 0 4px' }}>НДФЛ 13%</p><b style={{ color: C.info, fontSize: '14px' }}>{formatRub(grandNdfl)}</b></div>
        <div style={{ ...card, padding: '12px', backgroundColor: C.warningLight }}><p style={{ color: C.warning, fontSize: '11px', margin: '0 0 4px' }}>Страх.взносы 30.2%</p><b style={{ color: C.warning, fontSize: '14px' }}>{formatRub(grandIns)}</b></div>
        <div style={{ ...card, padding: '12px', backgroundColor: C.successLight }}><p style={{ color: C.success, fontSize: '11px', margin: '0 0 4px' }}>На руки</p><b style={{ color: C.success, fontSize: '15px' }}>{formatRub(grandNet)}</b></div>
        <div style={{ ...card, padding: '12px', backgroundColor: C.dangerLight, border: '1.5px solid ' + C.dangerBorder }}><p style={{ color: C.danger, fontSize: '11px', margin: '0 0 4px' }}>💰 Расход фирмы итого</p><b style={{ color: C.danger, fontSize: '15px' }}>{formatRub(grandTotalExpense)}</b><p style={{ color: C.textMuted, fontSize: '10px', margin: '2px 0 0' }}>Нач. + Страх. + Прочие</p></div>
      </div>
      {!!ledger.review.length && <p role="alert">Проверьте привязку и период актов № {ledger.review.join(', ')}. Возможно расхождение начислений.</p>}
      {actAccrued>0 && <p style={{color:C.text,fontSize:'13px'}}>
        По подписанным актам начислено {formatRub(actAccrued)}. Остаток к выплате через «Закрытие» — {formatRub(sumOf(allRows,'remaining'))}.
        Суммы актов входят в начисления за месяц окончания работ. В зарплатную выплату и расчёт удержаний по зарплате они не включены.
      </p>}
      {renderTable(staffRows, '👔 Штатные (оклад/ТД)')}
      {renderTable(sdelRows, '👷 Сдельщики/субподряд')}
      <FormerStaffPayments company={company} month={monthStr} staff={staff} payments={salaryPayments}
        matchSearch={matchSearch} search={listSearch} C={C} card={card}/>
      <div style={{ ...card, padding: '14px', marginTop: '14px', backgroundColor: C.bg }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '6px' }}>
          <b style={{ color: C.text, fontSize: '13px' }}>💼 Прочие затраты по фонду оплаты</b>
          <SubmitButton onClick={addExtra} pendingLabel="Ввод затрат…" style={btnO}>
            <Plus size={14} />
            Добавить
          </SubmitButton>
        </div>
        {extras.length === 0 ? (
          <p style={{ color: C.textMuted, fontSize: '12px' }}>Например: материальная помощь, отпускные, командировочные, корпоратив, обучение, спецодежда…</p>
        ) : (
          extras.map(extra => (
            <div key={extra.id} style={{ padding: '6px 0', borderBottom: '1px solid ' + C.border, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <span style={{ color: C.text, fontSize: '12px' }}>{extra.name}</span>
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <b style={{ color: C.warning, fontSize: '13px' }}>{formatRub(Number(extra.amount || 0))}</b>
                <SubmitButton aria-label={'Удалить статью «' + extra.name + '»'} title="Удалить статью"
                  onClick={() => removeExtra(extra)} style={{ ...btnR, padding: '2px 6px', fontSize: '10px' }}>
                  <Trash2 size={10} />
                </SubmitButton>
              </div>
            </div>
          ))
        )}
        {extras.length > 0 && (
          <div style={{ padding: '6px 0', display: 'flex', justifyContent: 'space-between', marginTop: '6px', fontWeight: '700' }}>
            <span>Итого прочих:</span>
            <b style={{ color: C.warning }}>{formatRub(grandExtras)}</b>
          </div>
        )}
      </div>
    </div>
  );
}
