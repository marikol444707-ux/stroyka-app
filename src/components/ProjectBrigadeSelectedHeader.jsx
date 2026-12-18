import React, { useRef, useState } from 'react';
import { ArrowLeft, Check, Download, Eye, Upload } from 'lucide-react';
import { API } from '../api';
import { buildPerformerContractHtml } from '../utils/contractTemplates';
import ProjectBrigadeOverview from './ProjectBrigadeOverview';

export default function ProjectBrigadeSelectedHeader({
  user,
  projectName,
  projectId,
  projectCity,
  selectedBrigadeContract,
  setSelectedBrigadeContract,
  brigadeContractItems = [],
  brigadePayments = [],
  executionOnly = false,
  readOnly = false,
  showFinance = false,
  setBrigadeContractItems,
  setBrigadeContracts,
  setBrigadePayments,
  showPreview,
  companyRequisites,
  companyName,
  staff = [],
  masterProfiles = [],
  users = [],
  uploadPhoto,
  C,
  btnG,
  btnO,
  btnB,
}) {
  const contractFileRef = useRef(null);
  const [savingContract, setSavingContract] = useState(false);
  const [contractError, setContractError] = useState('');
  const [reason, setReason] = useState('');
  const closed = ['Завершён','Расторгнут'].includes(selectedBrigadeContract.status);
  const finish = async status => {
    if (!reason.trim()) return setContractError('Укажите причину закрытия');
    setSavingContract(true);
    setContractError('');
    try {
      const response = await fetch(API + '/brigade-contracts/' + selectedBrigadeContract.id, {
        method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({status, reason:reason.trim()}),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.detail || 'Не удалось закрыть договор');
      const updated = {...selectedBrigadeContract, status};
      setSelectedBrigadeContract(updated);
      setBrigadeContracts(prev=>prev.map(row=>row.id===updated.id ? updated : row));
    } catch (e) {
      setContractError(e.message);
    } finally {
      setSavingContract(false);
    }
  };
  const closeContract = () => {
    setSelectedBrigadeContract(null);
    setBrigadeContractItems([]);
    setBrigadePayments([]);
  };

  const signContract = async (file) => {
    if (!file || typeof uploadPhoto !== 'function') return;
    setSavingContract(true);
    setContractError('');
    try {
      const scanUrl = await uploadPhoto(file, {projectId, projectName, context: 'brigade-contracts'});
      if (!scanUrl) throw new Error('Не удалось загрузить договор. Повторите попытку.');
      const response = await fetch(API + '/brigade-contracts/' + selectedBrigadeContract.id + '/signature', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({scanUrl}),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Не удалось сохранить договор.');
      const signedContract = {...selectedBrigadeContract, ...data};
      setSelectedBrigadeContract(signedContract);
      setBrigadeContracts(prev => prev.map(bc => bc.id === selectedBrigadeContract.id ? signedContract : bc));
    } catch (error) {
      setContractError(error.message || 'Не удалось сохранить договор.');
    } finally {
      setSavingContract(false);
      if (contractFileRef.current) contractFileRef.current.value = '';
    }
  };

  const staffPassportText = (s) => {
    if (!s) return '';
    const number = [s.passportSeries, s.passportNumber].filter(Boolean).join(' ').trim();
    const issued = [s.passportIssuedBy, s.passportIssuedDate].filter(Boolean).join(', ');
    return [number, issued].filter(Boolean).join('; ');
  };
  const referenceCopy = !selectedBrigadeContract.partySnapshot?.contractor &&
    (closed || selectedBrigadeContract.status === 'Подписан' || Boolean(selectedBrigadeContract.signedAt));
  const resolvePerformer = () => {
    // The API returns a user ID. Staff cards have a separate ID space.
    const id = Number(selectedBrigadeContract.contractorId);
    const company = Number(selectedBrigadeContract.companyId);
    const unique = (rows, matches) => {
      if (referenceCopy || !Number.isSafeInteger(id) || id <= 0) return null;
      const found = (rows || []).filter(row => {
        const owner = row?.companyId ?? row?.company_id;
        return row && (owner == null || Number(owner) === company) && matches(row);
      });
      return found.length === 1 ? found[0] : null;
    };
    const userRow = unique(users, row => Number(row.id) === id);
    const staffId = Number(userRow?.staffId ?? userRow?.staff_id);
    const st = unique(staff, row => {
      const linkedUser = row.userId ?? row.user_id;
      if (linkedUser != null) return Number(linkedUser) === id;
      return staffId > 0 && Number(row.id) === staffId;
    });
    const profile = unique(masterProfiles, row => Number(row.userId) === id);
    const type = selectedBrigadeContract.contractorType || profile?.contractType || st?.employmentType || 'Подряд';
    const fullName = profile?.fullName || st?.name || selectedBrigadeContract.brigadeName || 'Исполнитель';
    return {
      ...(st || {}),
      ...(profile || {}),
      fullName,
      name: fullName,
      brigadeName: selectedBrigadeContract.brigadeName || fullName,
      passport: profile?.passport || staffPassportText(st) || '',
      inn: profile?.inn || st?.inn || '',
      bankAccount: profile?.bankAccount || st?.bankAccount || '',
      bankName: profile?.bankName || st?.bankName || '',
      ogrnip: profile?.ogrnip || st?.ogrnip || '',
      kpp: profile?.kpp || '',
      ogrn: profile?.ogrn || st?.ogrnip || '',
      legalAddress: profile?.legalAddress || st?.address || '',
      bankBik: profile?.bankBik || st?.bankBik || '',
      bankCorr: profile?.bankCorr || st?.bankCorr || '',
      signatoryName: profile?.signatoryName || '',
      signatoryPosition: profile?.signatoryPosition || '',
      signatoryBasis: profile?.signatoryBasis || '',
      phone: profile?.phone || st?.phone || '',
      specialization: profile?.specialization || st?.specialization || st?.role || '',
      contractType: type,
    };
  };
  const missingRequisites = (performer) => {
    const type = String(selectedBrigadeContract.contractorType || performer.contractType || '').toLowerCase();
    const missing = [];
    if (!performer.fullName) missing.push('ФИО/название');
    if (!performer.inn) missing.push('ИНН');
    if ((type.includes('самозан') || type.includes('гпх')) && !performer.passport) missing.push('паспорт');
    if (type.includes('ип') && !performer.ogrnip) missing.push('ОГРНИП');
    if (type.includes('ооо')) {
      if (!performer.kpp) missing.push('КПП');
      if (!performer.ogrn) missing.push('ОГРН');
      if (!performer.legalAddress) missing.push('юридический адрес');
      if (!performer.signatoryName) missing.push('ФИО подписанта');
      if (!performer.signatoryPosition) missing.push('должность подписанта');
      if (!performer.signatoryBasis) missing.push('основание полномочий');
    }
    if (!type.includes('труд') && !performer.bankAccount) missing.push('расчётный счёт');
    if (!type.includes('труд') && !performer.bankName) missing.push('банк');
    return missing;
  };

  const showContract = () => {
    const total = brigadeContractItems.reduce((sum, item) => sum + item.quantity * item.priceBrigade, 0);
    const frozen = selectedBrigadeContract.partySnapshot;
    const performer = frozen?.contractor ? {
      ...frozen.contractor,
      contractType: frozen.contractor.type,
      name: frozen.contractor.fullName,
    } : resolvePerformer();
    const missing = missingRequisites(performer);
    const notice = referenceCopy
      ? '<p><b>Справочная копия.</b> Реквизиты сторон на дату подписания не сохранены. Сверьте с подписанным оригиналом.</p>'
      : '';
    const html = notice + (missing.length
      ? '<div style="border:1px solid #f59e0b;background:#fff7ed;padding:10px 12px;margin-bottom:12px;border-radius:8px;color:#92400e"><b>Внимание:</b> не хватает реквизитов: ' + missing.join(', ') + '. Заполните карточку исполнителя.</div>'
      : '') + buildPerformerContractHtml({
      company: frozen?.customer || (referenceCopy ? companyName : (companyRequisites?.fullName ? companyRequisites : companyName)),
      performer,
      contract: {
        ...selectedBrigadeContract,
        projectCity,
        id: selectedBrigadeContract.id,
        contractNumber: selectedBrigadeContract.contractNumber || 'БР-' + selectedBrigadeContract.id,
        contractType: selectedBrigadeContract.contractorType,
        project: projectName,
        projectName,
        totalAmount: total || selectedBrigadeContract.totalAmount || selectedBrigadeContract.planAmount || 0,
      },
      items: brigadeContractItems,
    });

    showPreview(html, 'Договор');
  };

  const loadFromPricelist = async () => {
    const res = await fetch(API + '/brigade-contracts/' + selectedBrigadeContract.id + '/load-from-pricelist', {method: 'POST'});
    const data = await res.json();

    if (!res.ok || !data.ok) {
      alert('Ошибка: ' + (data.detail || 'не удалось'));
      return;
    }

    const items = await fetch(API + '/brigade-contract-items/' + selectedBrigadeContract.id).then(r => r.json());
    setBrigadeContractItems(items);
    alert(pricelistLoadMessage(data) + (data.matchedFromEstimate ? '\nОбъёмы взяты из сметы: ' + data.matchedFromEstimate : ''));
  };

  return (
    <div style={{padding: '14px', border: `1px solid ${C.border}`, borderRadius: '14px', marginBottom: '15px', background: C.card}}>
    <div style={{display: 'flex', gap: '10px', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap'}}>
      <button onClick={closeContract} style={btnG}><ArrowLeft size={14}/>Назад</button>
      <span style={{padding: '4px 9px', borderRadius: '999px', fontSize: '11px', backgroundColor: C.accentLight, color: C.accent, fontWeight: 700}}>{selectedBrigadeContract.status || 'Статус не указан'}</span>
    </div>
    <div style={{marginTop: '12px'}}>
      <h3 style={{color: C.text, fontSize: '18px', lineHeight: 1.3, margin: 0}}>{selectedBrigadeContract.brigadeName}</h3>
      <p style={{color: C.textSec, fontSize: '12px', margin: '4px 0 0'}}>{projectName} · {selectedBrigadeContract.contractorType || 'Исполнитель'} · Договор {selectedBrigadeContract.contractNumber || 'БР-' + selectedBrigadeContract.id}</p>
    </div>
    <div style={{display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '14px'}}>
      {!readOnly && selectedBrigadeContract.status === 'Подписан' && user?.role === 'директор' && <>
        <input aria-label="Причина" placeholder="Причина закрытия" maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/>
        <button style={btnB} disabled={savingContract} onClick={()=>finish('Завершён')}>Завершить</button>
        <button style={btnO} disabled={savingContract} onClick={()=>finish('Расторгнут')}>Расторгнуть</button>
      </>}
      {!readOnly && !closed && !selectedBrigadeContract.partySnapshot && (
        <>
          <input ref={contractFileRef} type="file" accept="image/*,.pdf" style={{display: 'none'}} onChange={e => signContract(e.target.files?.[0])}/>
          <button disabled={savingContract} onClick={() => contractFileRef.current?.click()} style={btnO}>
            <Upload size={14}/>{savingContract ? 'Сохраняем…' : selectedBrigadeContract.status === 'Подписан' ? 'Проверить подписанный договор' : 'Загрузить подписанный договор'}
          </button>
        </>
      )}
      {selectedBrigadeContract.partySnapshot && <span style={{fontSize: '12px', color: '#059669', display: 'flex', gap: 4, alignItems: 'center'}}><Check size={14}/>Стороны зафиксированы</span>}
      <button onClick={showContract} style={btnB}><Eye size={14}/>Договор</button>
      {!readOnly && !closed && selectedBrigadeContract.pricelistId && (
        <button onClick={loadFromPricelist} style={{border: 'none', borderRadius: '10px', padding: '8px 16px', cursor: 'pointer', background: 'linear-gradient(135deg, #10b981, #059669)', color: 'white', fontWeight: '600', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px', boxShadow: '0 2px 8px rgba(16,185,129,0.3)'}}>
          <Download size={14}/>Подгрузить из прайса
        </button>
      )}
    </div>
    {contractError && <p role="alert" style={{color: '#dc2626', margin: '10px 0 0', fontSize: '12px'}}>{contractError}</p>}
    {selectedBrigadeContract.contractScanUrl && <p style={{color: C.textSec, margin: '10px 0 0', fontSize: '12px'}}>Подписанный оригинал сохранён в документах компании и используется во всех актах.</p>}
    {!executionOnly && <ProjectBrigadeOverview contract={selectedBrigadeContract} items={brigadeContractItems} payments={brigadePayments} showFinance={showFinance} C={C} />}
    </div>
  );
}

export function pricelistLoadMessage({added, skipped = 0, itemsLoaded}) {
  const count = added ?? itemsLoaded ?? 0;
  return count === 0 && skipped > 0
    ? 'Все позиции уже в договоре (' + skipped + ')'
    : 'Добавлено ' + count + ', пропущено ' + skipped + ' как повторы';
}
