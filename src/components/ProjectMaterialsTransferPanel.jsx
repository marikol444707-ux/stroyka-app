import { formatRuDate } from '../utils/ruDate';
import { proposedIssueForm } from '../utils/materialIssueForm';
import { confirmAction } from '../utils/actionDialogs';
import React from 'react';
import { API } from '../api';
import { materialPersonMatches, materialRecipientUserId, materialReturnMatchesPerson } from '../utils/materialPersonIdentity';
import { materialLookupText } from '../utils/materialMatchUtils';
import { _normalizeUnit } from '../utils/measureUtils';
import { inspectionAdmission } from '../utils/materialAdmission';
import {
  EmptyTransfersState,
  MaterialTransferForm,
  TransfersTable
} from './materials/ProjectMaterialsTransferParts';

const emptyTransfer = () => ({
  materialName: '',
  quantity: '',
  unit: 'шт',
  workPackage: '',
  items: [],
  toPerson: '',
  toPersonRole: '',
  toUserId: '',
  fromLocation: 'Основной склад',
  notes: '',
  transferDate: new Date().toISOString().split('T')[0],
});

const emptyProjectTransfer = (projectName) => ({
  ...emptyTransfer(),
  fromLocation: projectName || '',
});

export default function ProjectMaterialsTransferPanel({
  projectName,
  projectId,
  companyId,
  companyContext,
  refreshData,
  invoices = [],
  showTransferForm,
  setShowTransferForm,
  newTransfer,
  setNewTransfer,
  materialTransfers = [],
  setMaterialTransfers,
  materials = [],
  materialInspections = [],
  setMaterials,
  supplyRequests = [],
  staff = [],
  workJournal = [],
  history = [],
  workPackageOptions = [],
  user,
  C,
  card,
  inp,
  tbl,
  tblH,
  tblC,
  btnO,
  btnG,
  btnGr,
  btnB,
  btnR,
  normalizeUnit,
  convertUnits,
  fmtMeasure,
  showPreview,
  buildM15Content,
}) {
  const toNum = (v) => {
    if (v === null || v === undefined || v === '') return 0;
    const n = Number(String(v).replace(',', '.').replace(/\s+/g, ''));
    return Number.isFinite(n) ? n : 0;
  };
  const materialKey = (v) => materialLookupText(v || '');
  const materialUnitKey = (name, unit) => {
    const normalized = _normalizeUnit(unit || 'шт');
    const text = materialKey(name);
    const isGypsumBoard = /(гипсокарт|гкл|гипрок)/.test(text)
      && !/(грунтов|краск|клей|шпаклев|штукатур|смес|раствор)/.test(text);
    return normalized === 'л' && isGypsumBoard ? 'лист' : normalized;
  };
  const sourceProject = projectName || newTransfer.fromLocation || '';
  const normalizeTransferItems = React.useCallback((items = []) => (
    (Array.isArray(items) ? items : [])
      .map(item => ({
        materialName: item.materialName || item.name || '',
        quantity: item.quantity ?? '',
        unit: item.unit || 'шт',
        workPackage: item.workPackage || item.work_package || '',
      }))
      .filter(item => item.materialName)
  ), []);
  const transferItemsFromState = React.useCallback((transfer = {}) => {
    const explicitItems = Array.isArray(transfer.items) ? transfer.items : [];
    const cleaned = explicitItems
      .map(item => ({
        materialName: item.materialName || item.name || '',
        quantity: item.quantity ?? '',
        unit: item.unit || 'шт',
        workPackage: item.workPackage || item.work_package || '',
      }))
      .filter(item => item.materialName);
    if (cleaned.length > 0) return cleaned;
    if (!transfer.materialName) return [];
    return [{
      materialName: transfer.materialName,
      quantity: transfer.quantity,
      unit: transfer.unit || 'шт',
      workPackage: transfer.workPackage || '',
    }];
  }, []);
  const selectedTransferItems = React.useMemo(() => transferItemsFromState(newTransfer), [newTransfer, transferItemsFromState]);
  const primaryTransferItem = selectedTransferItems[0] || {
    materialName: newTransfer.materialName || '',
    quantity: newTransfer.quantity || '',
    unit: newTransfer.unit || 'шт',
    workPackage: newTransfer.workPackage || '',
  };
  const sameOwner = row => (!companyId || !(row.companyId ?? row.company_id) ||
    String(row.companyId ?? row.company_id) === String(companyId)) &&
    (!projectId || !(row.projectId ?? row.project_id) || String(row.projectId ?? row.project_id) === String(projectId));
  const stockMatches = (m, item) => sameOwner(m) && m.name === item.materialName &&
    (m.unit || 'шт') === (item.unit || 'шт') && m.project === sourceProject &&
    (m.workPackage || m.work_package || '') === (item.workPackage || '');
  const stockForTransferItem = item => materials.find(m => stockMatches(m, item));
  const transferItemQty = (item) => toNum(item.quantity);
  const transferItemStockQty = (item) => {
    const stock = stockForTransferItem(item);
    const raw = toNum(stock?.quantity);
    if (!stock || sourceProject === 'Основной склад') return raw;
    return inspectionAdmission({
      inspections: materialInspections,
      material: { ...stock, name: item.materialName || stock.name, unit: item.unit || stock.unit, workPackage: item.workPackage || stock.workPackage },
      project: { id: projectId, companyId, name: projectName },
      stockQty: raw,
    }).usable;
  };
  const transferItemOverStock = (item) => !!item.materialName && transferItemQty(item) > transferItemStockQty(item);
  const updateTransferItems = React.useCallback((itemsOrUpdater) => {
    setNewTransfer(prev => {
      const currentItems = transferItemsFromState(prev);
      const nextItemsRaw = typeof itemsOrUpdater === 'function' ? itemsOrUpdater(currentItems) : itemsOrUpdater;
      const normalizedItems = normalizeTransferItems(nextItemsRaw);
      const first = normalizedItems[0] || {materialName: '', quantity: '', unit: 'шт', workPackage: ''};
      return {
        ...prev,
        items: normalizedItems,
        materialName: first.materialName,
        quantity: first.quantity,
        unit: first.unit || 'шт',
        workPackage: normalizedItems.length === 1 ? (first.workPackage || '') : '',
      };
    });
  }, [normalizeTransferItems, setNewTransfer, transferItemsFromState]);
  const fmtQty = (qty, unit) => {
    if (fmtMeasure) return fmtMeasure(qty, unit);
    const n = Math.round(toNum(qty) * 1000) / 1000;
    return n.toLocaleString('ru-RU') + (unit ? ' ' + unit : '');
  };
  const parseJournalMaterials = (raw) => {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  };

  const availableMaterials = materials.filter(m => sameOwner(m) && m.project === sourceProject);
  const transfers = materialTransfers.filter(t => sameOwner(t) && t.projectName === projectName);
  const selectedStockQty = transferItemStockQty(primaryTransferItem);
  const hasStockOverrun = selectedTransferItems.some(item => transferItemOverStock(item));
  const receiverRole = (newTransfer.toPersonRole || '').trim().toLowerCase();
  const needsWorkPackage = !!projectName && ['мастер', 'бригадир', 'субподрядчик'].includes(receiverRole);
  const missingWorkPackage = needsWorkPackage && selectedTransferItems.some(item => !(item.workPackage || '').trim());

  const personMaterialBalance = (personName, materialName, workPackage = '', selectedUserId = null, selectedUnit = '') => {
    const nameKey = materialKey(materialName);
    const unitKey = selectedUnit ? materialUnitKey(materialName, selectedUnit) : '';
    if (!personName || !nameKey) return {issued: 0, pending: 0, used: 0, returned: 0, balance: 0};
    const people = (staff || []).filter(s => s.name === personName);
    const personId = selectedUserId || (people.length === 1 ? materialRecipientUserId(people[0]) : null);
    const transferBelongsToPerson = t => materialPersonMatches(
      t.toUserId ?? t.to_user_id, t.toPerson || t.to_person, personId, personName,
    );
    const sameMaterialUnit = (name, unit) => !unitKey || (
      materialKey(name) === nameKey && (!unit || materialUnitKey(name, unit) === unitKey)
    );
    let issued = 0;
    let pending = 0;
    let used = 0;
    let returned = 0;

    // Server write-offs use the source stock package. The UI therefore sums
    // all packages for this person and material, matching the object ledger.
    transfers
      .filter(t => transferBelongsToPerson(t) && materialKey(t.materialName) === nameKey && sameMaterialUnit(t.materialName, t.unit))
      .forEach(t => {
        if (t.signed) issued += toNum(t.quantity);
        else pending += toNum(t.quantity);
      });

    (workJournal || [])
      .filter(w => w.project === projectName && !['Отклонено', 'Аннулировано'].includes(w.status || '') && materialPersonMatches(w.masterId ?? w.master_id, w.masterName || w.master_name, personId, personName))
      .forEach(w => {
        parseJournalMaterials(w.materialsUsed !== undefined ? w.materialsUsed : w.materials_used)
          .filter(m => materialKey(m.name) === nameKey && sameMaterialUnit(m.name, m.unit))
          .forEach(m => {
            used += toNum(m.personalQuantity ?? m.personal_quantity ?? m.quantity);
          });
      });

    (history || [])
      .filter(h => h.project === projectName && h.type === 'возврат от мастера' && materialReturnMatchesPerson(h, personId, personName) && materialKey(h.material) === nameKey && sameMaterialUnit(h.material, h.unit))
      .forEach(h => { returned += toNum(h.quantity); });

    return {issued, pending, used, returned, balance: Math.max(0, issued - used - returned)};
  };

  const selectedPersonBalance = personMaterialBalance(newTransfer.toPerson, primaryTransferItem.materialName, primaryTransferItem.workPackage, newTransfer.toUserId ?? newTransfer.to_user_id, primaryTransferItem.unit);
  const [picked, setPicked] = React.useState({});
  const [busy, setBusy] = React.useState(false);
  const saving = React.useRef(false);
  const [remote, setRemote] = React.useState(null);
  const [recipientState, setRecipientState] = React.useState(null);
  const role = companyContext?.selectedCompany?.role || user?.role;
  const writable = Number(companyId) > 0 && Number(projectId) > 0 && (!companyContext || (
    companyContext.mode === 'company' && Number(companyContext.selectedCompanyId) === Number(companyId) &&
    !companyContext.loading && !companyContext.error && !companyContext.readOnly
  ));
  const scope = JSON.stringify([companyId, projectId, sourceProject, user?.id, role, writable]);
  const active = React.useRef(null);
  const [actionError, setActionError] = React.useState('');
  const [checkHistory, setCheckHistory] = React.useState(false);
  React.useLayoutEffect(() => {
    active.current = {};
    setCheckHistory(false);
    setActionError('');
    return () => { active.current = null; };
  }, [scope]);
  const companyHeaders = {'X-Company-Id': String(companyId), 'X-Company-Mode':'company'};
  // The staff/payroll list and request authors are not the access list for stock.
  // Always load eligible accounts for this exact company and project.
  React.useLayoutEffect(() => {
    setRecipientState(null);
  }, [showTransferForm, scope]);
  React.useEffect(() => {
    if (!showTransferForm || !writable) return;
    let current = true;
    fetch(API + '/material-transfers/recipients?project_id=' + encodeURIComponent(projectId), {
      headers: {'X-Company-Id': String(companyId), 'X-Company-Mode':'company'},
    }).then(async response => {
      if (!response.ok) throw new Error();
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error();
      const recipients = rows.filter(row => Number.isSafeInteger(row?.userId) && row.userId > 0 &&
        typeof row.name === 'string' && row.name.trim() &&
        ['мастер','бригадир','субподрядчик'].includes(row.role));
      if (current) setRecipientState({scope, recipients});
    }).catch(() => {
      if (current) setRecipientState({scope, recipients:[], failed:true});
    });
    return () => { current = false; };
  }, [showTransferForm, writable, companyId, projectId, scope]);
  const currentRecipients = writable && recipientState?.scope === scope ? recipientState : null;
  const recipients = currentRecipients?.recipients || [];
  const selectedRecipient = recipients.find(row => String(row.userId) === String(newTransfer.toUserId) &&
    row.name === newTransfer.toPerson && row.role === receiverRole);
  const recipientNotice = !writable ? 'Выберите доступную компанию и объект.'
    : !currentRecipients ? 'Загружаем доступных исполнителей…'
    : currentRecipients.failed ? 'Не удалось загрузить исполнителей. Закройте форму и откройте снова.'
    : !recipients.length ? 'Нет активных исполнителей с доступом к объекту и пакетам. Проверьте раздел «Люди → Доступ».'
    : newTransfer.toPerson && !selectedRecipient ? 'Получатель не подтверждён для объекта. Выберите исполнителя заново.' : '';
  // The mobile project view can open before the warehouse data is loaded.
  React.useEffect(() => {
    if (!showTransferForm || !companyId || !projectId || invoices.length) return;
    let active = true;
    setRemote(null);
    fetch(API + '/warehouse-invoices', {headers: {'X-Company-Id': String(companyId)}})
      .then(async response => {
        if (!response.ok) throw new Error();
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new Error();
        if (active) setRemote({scope, rows});
      }).catch(() => { if (active) setRemote({scope, rows: [], failed: true}); });
    return () => { active = false; };
  }, [showTransferForm, companyId, projectId, invoices.length, scope]);
  const loadingInvoices = !!(showTransferForm && companyId && projectId && !invoices.length && remote?.scope !== scope);
  const sources = invoices.length ? invoices : remote?.scope === scope ? remote.rows : [];
  const options = selectedTransferItems.map(item => {
    const key = JSON.stringify([scope, item.materialName, item.unit, item.workPackage]);
    const choices = sources.filter(r => {
      if (!companyId || !projectId || String(r.companyId) !== String(companyId) ||
          String(r.projectId) !== String(projectId) || r.project !== sourceProject ||
          r.status !== 'Принята' || r.sourceType !== 'supply_delivery' || !r.supplyDeliveryId ||
          !Array.isArray(r.items) || r.items.length !== 1) return false;
      const line = r.items[0];
      return line?.outsideEstimate === true && line.invoiceLineIndex === 0 &&
        (line.materialName || line.name) === item.materialName && (line.unit || 'шт') === item.unit &&
        (line.workPackage || 'Основная') === (item.workPackage || 'Основная');
    });
    const receipt = choices.length === 1 ? choices[0] : choices.find(r => String(r.id) === picked[key]);
    return {key, choices, receipt, item};
  });
  const canSaveTransfer = writable && !checkHistory && !busy && !loadingInvoices && options.every(o => !o.choices.length || o.receipt) &&
    selectedTransferItems.length > 0 &&
    selectedTransferItems.every(item => transferItemQty(item) > 0) &&
    !!selectedRecipient &&
    !hasStockOverrun &&
    !missingWorkPackage;

  const matchingRequestForItem = (item) => {
    const matName = (item.materialName || '').toLowerCase().trim();
    if (!matName) return null;

    return supplyRequests.find(r => {
      if (r.project !== projectName) return false;
      if (r.status === 'Отменена' || r.status === 'Отклонена') return false;
      const requestName = (r.materialName || '').toLowerCase().trim();
      if (!requestName) return false;
      return requestName.includes(matName.split(' ')[0]) || matName.includes(requestName.split(' ')[0]);
    });
  };
  const matchingRequest = matchingRequestForItem(primaryTransferItem);

  const saveTransfer = async () => {
    if (selectedTransferItems.length === 0 || !newTransfer.toPerson) return;
    if (!canSaveTransfer) {
      alert(hasStockOverrun
        ? 'Нельзя выдать больше остатка на складе.'
        : missingWorkPackage
          ? 'Для выдачи мастеру, бригадиру или субподрядчику выберите пакет работ.'
        : 'Укажите материалы, получателя и количество больше нуля по каждой строке.');
      return;
    }

    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    const operation = active.current;
    setActionError('');
    const savedTransfers = [];
    try {
      for (const {item, receipt} of options) {
        if (active.current !== operation) return;
        const data = {
          ...newTransfer,
          items: undefined,
          issueForm: proposedIssueForm(newTransfer),
          companyId, projectId,
          invoiceId: receipt?.id,
          invoiceLineIndex: receipt ? 0 : undefined,
          invoice_id: undefined, invoice_line_index: undefined,
          materialName: item.materialName,
          quantity: transferItemQty(item),
          unit: item.unit,
          workPackage: item.workPackage,
          projectName,
          fromLocation: sourceProject,
          createdBy: user.name,
        };
        const res = await fetch(API + '/material-transfers', {
          method: 'POST',
          headers: {...companyHeaders, 'Content-Type': 'application/json'},
          body: JSON.stringify(data),
        });
        const saved = await res.json();
        if (active.current !== operation) return;
        if (!res.ok || saved?.ok !== true || saved.error || saved.detail || !Number.isSafeInteger(saved.id) || saved.id < 1) {
          setCheckHistory(![400,401,403,404,409,422].includes(res.status));
          setActionError('Нет подтверждения передачи «' + item.materialName + '». ' +
            (typeof saved?.detail === 'string' ? saved.detail : 'Проверьте журнал выдачи.'));
          return;
        }
        savedTransfers.push({id: saved.id, data:{...data, issuePartySnapshot:saved.issuePartySnapshot}});
      }
      setNewTransfer(emptyProjectTransfer(projectName));
      setShowTransferForm(false);
      setPicked({});
    } catch {
      if (active.current === operation) {
        setCheckHistory(true);
        setActionError('Ответ сервера не получен. Перед повтором обновите журнал выдачи.');
      }
    } finally {
      if (active.current === operation && savedTransfers.length) {
        setMaterialTransfers(prev => [...savedTransfers.map(row => ({...row.data, id: row.id, signed: false})).reverse(), ...prev]);
        setMaterials(prev => savedTransfers.reduce((acc, row) => acc.map(m => stockMatches(m, row.data)
          ? {...m, quantity: toNum(m.quantity) - toNum(row.data.quantity)} : m), prev));
        if (savedTransfers.length < options.length) updateTransferItems(selectedTransferItems.slice(savedTransfers.length));
      }
      saving.current = false;
      setBusy(false);
    }
  };

  const actionable = t => writable && !t.signed && sameOwner(t) &&
    Number(t.companyId ?? t.company_id) === Number(companyId) && t.projectName === projectName;
  const canSign = t => actionable(t) &&
    materialPersonMatches(t.toUserId ?? t.to_user_id, t.toPerson, user?.id, user?.name);
  const canCancel = t => actionable(t) &&
    ['директор','зам_директора','кладовщик','снабженец','прораб'].includes(role);
  const updateTransfer = async (transfer, signing) => {
    if (saving.current || !(signing ? canSign(transfer) : canCancel(transfer))) return;
    const operation = active.current;
    saving.current = true;
    setBusy(true);
    setActionError('');
    try {
      if (!signing && !await confirmAction('Отменить передачу №' + transfer.id + ' и вернуть на склад «' +
          transfer.materialName + '», ' + fmtQty(transfer.quantity,transfer.unit) + '?')) return;
      if (active.current !== operation) return;
      const response = await fetch(API + '/material-transfers/' + transfer.id + (signing ? '/sign' : ''), {
        method: signing ? 'PUT' : 'DELETE', headers:companyHeaders,
      });
      const result = await response.json();
      if (active.current !== operation) return;
      if (!response.ok || result?.ok !== true || result.error || result.detail) {
        setActionError(typeof result?.detail === 'string' ? result.detail : 'Нет подтверждения. Сверьте журнал выдачи.');
        return;
      }
      const matches = t => t.id === transfer.id && actionable(t);
      if (signing) {
        const signedAt = new Date().toISOString();
        setMaterialTransfers(prev => prev.map(t => matches(t) ? {
          ...t, signed:true, signedAt, receiptPartySnapshot:result.receiptPartySnapshot || t.receiptPartySnapshot,
        } : t));
      } else {
        setMaterialTransfers(prev => prev.filter(t => !matches(t)));
        // A repeated cancellation also returns ok. Only the server knows whether stock changed.
        try { await refreshData(); }
        catch {
          if (active.current === operation) setActionError('Передача отменена. Обновите склад для сверки остатков.');
        }
      }
    } catch {
      if (active.current === operation) setActionError('Ответ не получен. Сверьте журнал выдачи перед повтором.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <div>
      {showTransferForm && loadingInvoices && <p role="status">Загружаем накладные объекта…</p>}
      {showTransferForm && !invoices.length && remote?.scope === scope && remote?.failed &&
        <p role="alert">Накладные не загрузились. Для выдачи вне сметы повторно откройте форму.</p>}
      {showTransferForm && options.filter(o => o.choices.length).map(({key, choices, receipt, item}) => (
        <label key={key} style={{display: 'block', marginBottom: 10}}>
          Вне сметы · {item.materialName} · {item.workPackage || 'Основная'}
          <select aria-label={'Накладная на материал «' + item.materialName + '»'} style={{...inp, width: '100%'}}
            value={receipt?.id || ''} disabled={busy}
            onChange={e => setPicked({...picked, [key]: e.target.value})}>
            {!receipt && <option value="">Выберите накладную</option>}
            {choices.map(r => <option key={r.id} value={r.id}>
              № {r.number || r.id} · {formatRuDate(r.date)} · {r.supplierName || 'поставка'} · приход {fmtQty(r.items[0].quantity, item.unit)} · ID {r.id}
            </option>)}
          </select>
        </label>
      ))}
      {showTransferForm && (
        <fieldset disabled={busy} style={{padding:0,margin:0,minWidth:0,border:0}}>
        <MaterialTransferForm
          projectName={projectName}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnGr={btnGr}
          availableMaterials={availableMaterials}
          newTransfer={newTransfer}
          setNewTransfer={setNewTransfer}
          selectedTransferItems={selectedTransferItems}
          updateTransferItems={updateTransferItems}
          selectedStockQty={selectedStockQty}
          selectedPersonBalance={selectedPersonBalance}
          hasStockOverrun={hasStockOverrun}
          matchingRequest={matchingRequest}
          matchingRequestForItem={matchingRequestForItem}
          personMaterialBalance={personMaterialBalance}
          transferItemStockQty={transferItemStockQty}
          transferItemOverStock={transferItemOverStock}
          normalizeUnit={normalizeUnit}
          convertUnits={convertUnits}
          fmtQty={fmtQty}
          recipients={recipients}
          recipientNotice={recipientNotice}
          selectedRecipient={selectedRecipient}
          workPackageOptions={workPackageOptions}
          needsWorkPackage={needsWorkPackage}
          missingWorkPackage={missingWorkPackage}
          canSaveTransfer={canSaveTransfer}
          saveTransfer={saveTransfer}
          setShowTransferForm={setShowTransferForm}
        />
        </fieldset>
      )}

      {actionError && <p role="alert">{actionError}</p>}
      {showTransferForm && checkHistory && <label>
        <input type="checkbox" checked={false} onChange={()=>{setCheckHistory(false); setActionError('');}}/>
        Сверил журнал, передача не проведена
      </label>}
      <TransfersTable
        transfers={transfers}
        C={C}
        tbl={tbl}
        tblH={tblH}
        tblC={tblC}
        btnO={btnO}
        btnB={btnB}
        btnR={btnR}
        fmtQty={fmtQty}
        personMaterialBalance={personMaterialBalance}
        busy={busy}
        canSign={canSign}
        canCancel={canCancel}
        signTransfer={t => updateTransfer(t,true)}
        deleteTransfer={t => updateTransfer(t,false)}
        showPreview={showPreview}
        buildM15Content={buildM15Content}
      />

      {transfers.length === 0 && (
        <EmptyTransfersState C={C} card={card}/>
      )}
    </div>
  );
}
