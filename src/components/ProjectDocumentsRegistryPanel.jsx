import SubmitButton from './common/SubmitButton';
import { checkedWrite } from '../utils/checkedWrite';
import { confirmAction } from '../utils/actionDialogs';
import ControlOriginals from './ControlOriginals';
import React, { useEffect, useState } from 'react';
import { Check, Eye, Plus, Trash2, Upload, X } from 'lucide-react';
import { API } from '../api';
import { moscowTime, useCompanyZone } from '../utils/moscowTime';
import DocumentRecognitionPanel from './DocumentRecognitionPanel';
import { createProjectDocumentForm } from '../features/documents/projectDocumentInitialForms';
import { canReviewProjectDocuments, displayDueDate } from '../features/documents/projectDocumentReviewLinks';
import { AssignmentLink } from '../features/notifications/AssignmentLink';
import { positiveStoredId } from '../features/estimates/projectEstimateOwnership';
import { RecordFocus } from '../features/navigation/RecordFocus';
import { openOrCreateSourceAssignment, sourceAssignmentPayload } from '../features/assignments/openSourceAssignment';
import { remainingJournalRows } from '../features/documents/ks2Volumes';
import CustomerSettlementPanel from '../features/customer-settlement/CustomerSettlementPanel';
import LegalTemplateConstructor from '../features/legal-templates/LegalTemplateConstructor';
import ProjectCustomerSelect from '../features/projects/ProjectCustomerSelect';

const DOC_TYPES = ['Договор', 'Акт КС-2', 'Акт КС-3', 'АОСР', 'Доп.соглашение', 'Акт выполненных работ', 'Журнал', 'Счёт', 'Письмо', 'Другое'];
const SIGN_STATUSES = ['Не подписан', 'На подписи', 'Подписан'];
const GROUPS = [
  {key: 'customer', label: '📁 Документы с заказчиком'},
  {key: 'contractor', label: '📁 Документы с мастерами / бригадой'},
];
const isCustomerContract = doc => doc?.side === 'customer' && /(договор|контракт|соглаш)/i.test(doc?.docType || '');
const isCustomerKsAct = doc => doc?.side === 'customer' && ['Акт КС-2', 'Акт КС-3'].includes(doc?.docType);

const isKs3 = doc => isCustomerKsAct(doc) && doc.docType === 'Акт КС-3';
const rubles = amount => Number(amount || 0).toLocaleString('ru-RU', {minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
const cents = doc => Math.round(Number(doc.amount || 0)*100);

function Ks3Review({doc, documents, confirmSigned, btnO, C, fileSrc}) {
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const used = documents.filter(isKs3).flatMap(d => d.partySnapshot?.includedKs2 || []);
  const eligible = documents.filter(d =>
    d.docType === 'Акт КС-2' && d.side === 'customer' && d.signStatus === 'Подписан' &&
    d.projectId === doc.projectId && d.companyId === doc.companyId && doc.basisContractDocumentId &&
    d.basisContractDocumentId === doc.basisContractDocumentId && d.partySnapshotHash &&
    d.partySnapshot?.bothSignaturesVerified === true && d.partySnapshot?.frozenBy?.role === 'директор' &&
    d.scanUrl && d.scanUrl !== doc.scanUrl && d.scanUrl === d.partySnapshot?.source?.fileUrl &&
    cents(d)>0 && !used.some(item => item.documentId===d.id || item.fileId===d.partySnapshot.source.fileId));
  const selected = eligible.filter(d=>picked.includes(d.partySnapshotHash));
  const total = selected.reduce((sum,d)=>sum+cents(d),0);
  const canConfirm = selected.length>0 && total===cents(doc) && selected.length===picked.length;
  return (
    <fieldset style={{flexBasis:'100%',minWidth:0,border:'1px solid '+C.border,borderRadius:8,padding:12,fontSize:13}}>
      <legend>Акты КС-2 за этот период</legend>
      {!eligible.length && <div>Сначала подтвердите КС-2 по тому же договору. Уже включённые акты здесь не показываются.</div>}
      {eligible.map(d=><div key={d.id} style={{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap',padding:'6px 0'}}>
        <label style={{display:'inline-flex',gap:6,alignItems:'center'}}>
          <input type="checkbox" checked={picked.includes(d.partySnapshotHash)} disabled={busy}
            onChange={e=>{const on=e.target.checked;setPicked(current=>on
              ? [...current,d.partySnapshotHash] : current.filter(hash=>hash!==d.partySnapshotHash));}}/>
          КС-2 № {d.number || d.id} · {displayDueDate(d.docDate)} · {rubles(d.amount)}
        </label>
        <a href={fileSrc(d.scanUrl)} target="_blank" rel="noreferrer">Открыть КС-2</a>
      </div>)}
      <p style={{margin:'8px 0'}}>Выбрано {selected.length} на {rubles(total/100)} · КС-3 за период {rubles(doc.amount)}</p>
      {selected.length>0 && !canConfirm && <p role="alert">Сумма выбранных КС-2 должна совпадать с суммой КС-3 за период.</p>}
      <button type="button" disabled={!canConfirm || busy} style={{...btnO,opacity:canConfirm&&!busy?1:0.55}}
        onClick={async()=>{if (!canConfirm || busy) return;setBusy(true);
          try {await confirmSigned(doc,selected);} finally {setBusy(false);}}}>
        Подтвердить обе подписи и состав КС-3
      </button>
    </fieldset>
  );
}

const reviewHistoryRoles = ['директор','зам_директора','главный_инженер','прораб','сметчик'];
const historyDecision = {submit:'Направлено на согласование',return:'Возвращено на доработку',
  approve:'Согласовано',archive:'В архиве',restore:'Восстановлено'};

function DocumentReviewHistory({doc, user, C, btnG}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({loading:false, error:false, data:null});
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setState({loading:true,error:false,data:null});
    fetch(API + '/project-documents/' + doc.id + '/review-history', {cache:'no-store'})
      .then(async response => {
        if (!response.ok) throw new Error('history');
        const data = await response.json();
        if (Number(data.companyId)!==Number(doc.companyId ?? doc.company_id)
          || Number(data.projectId)!==Number(doc.projectId ?? doc.project_id)
          || Number(data.documentId)!==Number(doc.id) || !Array.isArray(data.events)) throw new Error('history');
        if (!cancelled) setState({loading:false,error:false,data});
      }).catch(() => {if (!cancelled) setState({loading:false,error:true,data:null});});
    return () => {cancelled=true;};
  }, [open,doc.id,doc.companyId,doc.company_id,doc.projectId,doc.project_id]);
  const zone = useCompanyZone();
  const actors = new Map();
  for (const event of state.data?.events || []) {
    const name = event.actorName?.trim();
    if (event.actorId && name) actors.set(String(event.actorId), name);
  }
  const person = id => {
    if (!id) return '—';
    if (Number(id) === Number(user.id)) return 'Вы';
    return actors.get(String(id)) || 'Сотрудник № ' + id;
  };
  return <div style={{flexBasis:'100%',minWidth:0}}>
    <button type="button" style={{...btnG,minHeight:44}} aria-expanded={open}
      onClick={()=>{setState({loading:true,error:false,data:null});setOpen(value=>!value);}}>
      {open?'Скрыть историю':'История согласования'}
    </button>
    {open&&<div aria-label="История согласования" role="region" style={{marginTop:8,overflowWrap:'anywhere',fontSize:12,color:C.text}}>
      {state.loading&&<p role="status">Загрузка истории…</p>}
      {state.error&&<p role="alert">Не удалось загрузить историю. Закройте и откройте её снова.</p>}
      {state.data&&!state.data.available&&<p>История пока недоступна.</p>}
      {state.data?.available&&state.data.events.length===0&&<p>Сохранённых решений пока нет.</p>}
      {state.data?.available&&state.data.events.length>0&&<ol style={{margin:0,paddingLeft:22}}>
        {state.data.events.map(event=><li key={event.id} style={{padding:'8px 0',borderBottom:'1px solid '+C.border}}>
          <strong>{historyDecision[event.decision] || 'Решение'} · ред. {event.contentVersion}</strong>
          <div>{person(event.actorId)}{event.actorRole?' · '+event.actorRole:''}{event.createdAt?' · '+moscowTime(event.createdAt, true, zone):''}</div>
          {event.reason&&<div>Причина: {event.reason}</div>}
          {event.assigneeId&&<div>Ответственный: {person(event.assigneeId)}</div>}
          {event.dueAt&&<div>Срок: {displayDueDate(event.dueAt)}</div>}
        </li>)}
      </ol>}
    </div>}
  </div>;
}

export default function ProjectDocumentsRegistryPanel({
  projectId,
  projectName,
  projectCustomerName = '',
  projectClientId = null,
  companyContext,
  projectDocuments = [],
  companyId, refreshProjectList, relatedDocuments = [], workJournal: _pagedJournal = [],
  newProjectDoc,
  setNewProjectDoc,
  showDocForm,
  setShowDocForm,
  uploadingDoc,
  setUploadingDoc,
  uploadPhoto,
  fileSrc,
  loadAll,
  user,
  C,
  card,
  inp,
  btnO,
  btnG,
  btnB,
  btnR,
  createAiTask,
  navigateTo,
  showPreview,
  doPrint,
}) {
  const [customerDefault, setCustomerDefault] = useState(false);
  const [docError, setDocError] = useState('');
  const [archiveView, setArchiveView] = useState(false);
  const [customerLink, setCustomerLink] = useState({id: projectClientId || null, name: projectCustomerName || ''});
  const [customerLinkBusy, setCustomerLinkBusy] = useState(false);
  const [customerLinkError, setCustomerLinkError] = useState('');
  useEffect(() => {
    setCustomerLink({id: projectClientId || null, name: projectCustomerName || ''});
    setCustomerLinkError('');
  }, [projectId, projectClientId, projectCustomerName]);
  const effectiveCustomerId = customerLink.id || projectClientId || null;
  const saveCustomerLink = async next => {
    const selectedCompanyId = companyId || companyContext?.selectedCompanyId;
    if (!next?.clientId || !projectId || !selectedCompanyId || customerLinkBusy) return;
    setCustomerLinkBusy(true);
    setCustomerLinkError('');
    try {
      const response = await fetch(API + '/projects/' + projectId, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Company-Mode': 'company',
          'X-Company-Id': String(selectedCompanyId),
        },
        body: JSON.stringify({clientId: Number(next.clientId)}),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.detail || 'Не удалось сохранить карточку заказчика');
      setCustomerLink({id: Number(next.clientId), name: next.client || ''});
      setCustomerLinkError('');
      await loadAll();
      await refreshProjectList?.();
    } catch (error) {
      setCustomerLinkError(error?.message || 'Не удалось сохранить карточку заказчика');
    } finally {
      setCustomerLinkBusy(false);
    }
  };
  const [returnDraft, setReturnDraft] = useState(null);
  const linkState = React.useContext(AssignmentLink);
  const setAssignmentLink = Array.isArray(linkState) ? linkState[1] : null;
  const focusState = React.useContext(RecordFocus);
  const focus = Array.isArray(focusState) ? focusState[0] : null;
  const requested = React.useRef(null);
  const openedDocument = React.useRef(null);
  const [completed, setCompleted] = useState(null);
  const [dismissedFocus, setDismissedFocus] = useState(null);
  const belongs = doc => {
    const owner=doc.companyId ?? doc.company_id;
    const parent=doc.projectId ?? doc.project_id;
    if (companyId && Number(owner)!==Number(companyId)) return false;
    if (parent) return Number(parent)===Number(projectId);
    return (doc.projectName || doc.project || doc.project_name)===projectName;
  };
  const documentId = focus !== dismissedFocus && focus?.recordType === 'document' && positiveStoredId(focus.id);
  const selectedDocument = documentId && positiveStoredId(focus.companyId) === Number(companyId)
    && positiveStoredId(focus.projectId) === Number(projectId);
  // Old notifications carry just the ID. They may target a row already in
  // this registry, but must never trigger a lookup in another scope.
  const localNotice = documentId && focus.companyId == null && focus.projectId == null;
  const focused = (selectedDocument || localNotice) && projectDocuments.find(doc => {
    if (positiveStoredId(doc.id) !== documentId) return false;
    if (focus.version && String(focus.version) !== String(doc.contractVersion || doc.contract_version || '')) return false;
    const owner = doc.companyId ?? doc.company_id;
    if (localNotice) return (companyId != null || owner == null) && belongs(doc);
    return positiveStoredId(owner) === Number(companyId)
      && positiveStoredId(doc.projectId ?? doc.project_id) === Number(projectId);
  });
  const membership = companyContext?.selectedCompany;
  const missing = selectedDocument && !focused && typeof loadAll === 'function'
    && companyContext?.mode === 'company' && !companyContext.loading && !companyContext.error
    && Number(companyContext.selectedCompanyId) === Number(companyId)
    && Number(membership?.companyId) === Number(companyId) && membership.role === user?.role
    && membership.active !== false && membership.companyActive !== false && !user?.supportDataSession;
  // Search can see a new document before the open registry does. Only reload
  // this scope once per selection, even when the parent recreates loadAll.
  useEffect(() => {
    if (!missing || requested.current === focus) return;
    requested.current = focus;
    const finish = () => {
      if (requested.current === focus) setCompleted(focus);
    };
    Promise.resolve(loadAll()).then(finish, finish);
  }, [missing, focus, loadAll]);
  useEffect(() => {
    if (!missing) return;
    // The user moved on while the registry was loading. Keep the refreshed
    // data, but leave the current tab and keyboard focus alone.
    const dismiss = () => setDismissedFocus(focus);
    document.addEventListener('focusin', dismiss, {once:true});
    return () => document.removeEventListener('focusin', dismiss);
  }, [missing, focus]);
  const archivedTarget = focused && Boolean(focused.archivedAt);
  useEffect(() => {
    if (!focused || openedDocument.current === focus) return;
    if (archivedTarget !== archiveView) {
      setArchiveView(archivedTarget);
      return;
    }
    const node = document.getElementById('project-document-' + documentId);
    if (!node) return;
    openedDocument.current = focus;
    node.scrollIntoView?.({block: 'center'});
    node.focus({preventScroll: true});
  }, [focus, focused, archivedTarget, archiveView, documentId]);
  const readOnly = user?.role === 'стройконтроль';
  const canApprove = canReviewProjectDocuments(user?.role);
  const member = companyContext?.selectedCompany;
  const projectWriteRole = member?.role || user?.role;
  const canReadReviewHistory = reviewHistoryRoles.includes(user?.role) && !user?.supportDataSession
    && companyContext?.mode === 'company' && !companyContext.loading && !companyContext.error
    && Number(companyContext.selectedCompanyId) === Number(companyId)
    && Number(member?.companyId) === Number(companyId) && member.role === user.role
    && member.active !== false && member.companyActive !== false;
  const showAmounts = !['прораб', 'технадзор', 'стройконтроль'].includes(user?.role);
  const linked=relatedDocuments.filter(belongs);
  const contractRow = React.useRef(null);
  const contractKind = focus?.recordType === 'contract' ? 'Договор исполнителя'
    : focus?.recordType === 'brigade_contract' ? 'Договор бригады' : null;
  const focusedContract = contractKind
    && Number(focus.companyId) === Number(companyId) && Number(focus.projectId) === Number(projectId)
    && linked.find(item => item.kind === contractKind && Number(item.id) === Number(focus.id)
      && Number(item.projectId ?? item.project_id) === Number(projectId));
  const hasContract = Boolean(focusedContract);
  useEffect(() => {
    if (!hasContract) return;
    contractRow.current?.scrollIntoView?.({block: 'center'});
    contractRow.current?.focus({preventScroll: true});
  }, [focus, hasContract]);
  const customerContracts = projectDocuments
    .filter(doc => belongs(doc) && isCustomerContract(doc) && doc.partySnapshot)
    .sort((left, right) => Number(right.contractVersion || 1) - Number(left.contractVersion || 1) || Number(right.id) - Number(left.id));
  const [projectJournal, setProjectJournal] = useState([]);
  const [journalReady, setJournalReady] = useState(false);
  const selectedVolumes = Array.isArray(newProjectDoc.journalVolumes) ? newProjectDoc.journalVolumes : [];
  const remainingWorks = remainingJournalRows(projectJournal, projectDocuments, {id: projectId, companyId, name: projectName});
  useEffect(() => {
    if (!showDocForm || newProjectDoc.docType !== 'Акт КС-2' || newProjectDoc.side !== 'customer' || !projectId) {
      setJournalReady(false);
      return undefined;
    }
    let cancelled = false;
    setJournalReady(false);
    fetch(API + '/work-journal?project_id=' + Number(projectId) + '&status=' + encodeURIComponent('Подтверждено'))
      .then(async response => {
        const rows = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(rows)) throw new Error('journal');
        if (!cancelled) {
          setProjectJournal(rows);
          setJournalReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProjectJournal([]);
          setJournalReady(true);
          setDocError('Не удалось загрузить полный журнал объекта для выбора объёма КС-2');
        }
      });
    return () => { cancelled = true; };
  }, [showDocForm, newProjectDoc.docType, newProjectDoc.side, projectId]);

  const saveDocument = async () => {
    if (readOnly) return;
    if (!showAmounts && isCustomerKsAct(newProjectDoc)) {
      setDocError('Выберите технический документ');
      return;
    }
    if (!newProjectDoc.docType) {
      alert('Укажите тип документа');
      return;
    }
    if (isCustomerKsAct(newProjectDoc)) {
      if (!newProjectDoc.basisContractDocumentId) {
        setDocError('Для акта КС с заказчиком выберите подписанный договор-основание');
        return;
      }
      const amount=String(newProjectDoc.amount ?? '').replace(/\s/g,'').replace(',','.');
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(amount) || Number(amount)<=0) {
        setDocError('Укажите сумму за период в рублях и копейках');
        return;
      }
      if (newProjectDoc.signStatus === 'Подписан') {
        setDocError('Сначала сохраните файл КС. Затем директор проверит подписи обеих сторон.');
        return;
      }
      if (newProjectDoc.docType === 'Акт КС-2') {
        if (!journalReady) {
          setDocError('Дождитесь загрузки полного журнала объекта');
          return;
        }
        if (!selectedVolumes.length) {
          setDocError('Выберите оставшийся принятый объём для КС-2');
          return;
        }
        for (const item of selectedVolumes) {
          const row = remainingWorks.find(work => Number(work.id) === Number(item.journalId));
          const quantity = Number(String(item.quantity ?? '').replace(',', '.'));
          if (!row || !(quantity > 0) || quantity - row.remainingQuantity > 1e-9) {
            setDocError('Укажите объём больше нуля и не больше доступного остатка');
            return;
          }
        }
      }
    }
    setDocError('');

    const response = await fetch(API + '/project-documents', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify((({journalVolumes, ...doc}) => ({
        ...doc, projectId, projectName, uploadedBy: user.name,
        ...(isCustomerKsAct(newProjectDoc)?{amount:String(newProjectDoc.amount).replace(/\s/g,'').replace(',','.')}:{}),
        ...(newProjectDoc.docType==='Акт КС-2' && newProjectDoc.side==='customer' && selectedVolumes.length
          ? {journalVolumes: selectedVolumes.map(item => ({
            journalId: Number(item.journalId),
            quantity: String(item.quantity).replace(',', '.'),
          }))} : {}),
      }))(newProjectDoc)),
    });
    let result = {};
    try { result = await response.json(); } catch (_) {}
    if (!response.ok) {
      alert(result.detail || 'Не удалось сохранить документ');
      return;
    }
    setNewProjectDoc(createProjectDocumentForm());
    setShowDocForm(false);
    await loadAll();
  };

  const uploadNewScan = async (file) => {
    if (!file) return;
    setUploadingDoc(true);
    const url = await uploadPhoto(file, {
      projectId,
      projectName,
      context: 'project-documents',
      preferProtectedUrl: true,
    });
    setUploadingDoc(false);
    if (url) {
      setNewProjectDoc(prev => ({
        ...prev,
        scanUrl: url,
      }));
    }
  };

  const uploadExistingScan = async (doc, file) => {
    if (!file) return;
    const url = await uploadPhoto(file, {
      projectId,
      projectName,
      context: 'project-documents',
      preferProtectedUrl: true,
    });
    if (url) {
      const response = await fetch(API + '/project-documents/' + doc.id, {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({scanUrl: url}),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        alert(error.detail || 'Не удалось сохранить скан документа');
        return;
      }
      await loadAll();
    }
  };

  const confirmSigned = async (doc, selected=[]) => {
    const ks = isCustomerKsAct(doc);
    if (ks && (user?.role !== 'директор' || !doc.scanUrl ||
      !(await confirmAction('Вы проверили загруженный экземпляр «' + doc.docType + ' № ' + (doc.number || doc.id) +
        '» на '+rubles(doc.amount)+(isKs3(doc)?' и выбранные КС-2 ('+selected.length+')':'')+
        ' и подтверждаете наличие обеих подписей?')))) return;
    const response = await fetch(API + '/project-documents/' + doc.id, {
      method:'PUT',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({signStatus:'Подписан',
        ...(ks ? {bothSignaturesVerified:true,verifiedScanUrl:doc.scanUrl} : {}),
        ...(isKs3(doc)?{ks2Documents:selected.map(d=>({documentId:d.id,partySnapshotHash:d.partySnapshotHash}))}:{})}),
    });
    let result={};
    try { result=await response.json(); } catch (_) {}
    if (!response.ok) {
      alert(result.detail || 'Не удалось зафиксировать подписанный договор');
      return;
    }
    await loadAll();
  };

  const deleteDocument = async (docId) => {
    if (!(await confirmAction('Удалить документ?'))) return;
    if (!await checkedWrite(API + '/project-documents/' + docId, {method: 'DELETE'})) return false;
    await loadAll();
  };

  const postLifecycle = async (doc, path, body) => {
    const response = await fetch(API + '/project-documents/' + doc.id + path, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body || {}),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      alert(result.detail || 'Не удалось изменить документ');
      return false;
    }
    await loadAll();
    return true;
  };

  const createNextVersion = doc => {
    setCustomerDefault(false);
    setNewProjectDoc({
      ...createProjectDocumentForm(),
      side: doc.side,
      docType: doc.docType,
      number: doc.number,
      counterparty: doc.counterparty,
      revisesDocumentId: doc.id,
    });
    setShowDocForm(true);
  };

  const toggleNewDocument = () => {
    const next=!showDocForm;
    if (next) {
      setCustomerDefault(true);
      setNewProjectDoc({
        ...createProjectDocumentForm(),
        counterparty:projectCustomerName,
      });
    }
    setShowDocForm(next);
  };

  const cancelNewDocument = () => {
    setNewProjectDoc(createProjectDocumentForm());
    setShowDocForm(false);
  };

  return (
    <div>
      <div style={{...card, padding: '14px', marginBottom: '12px', backgroundColor: C.accentLight, border: '1.5px solid ' + C.accentBorder}}>
        <p style={{margin: 0, color: C.text, fontSize: '12px', lineHeight: 1.5}}>
          📁 Реестр всех документов по объекту: договоры, акты, доп.соглашения, журналы — с загрузкой <b>скана подписанного бумажного документа</b>. Когда объект закроют в архив, документы сохранятся здесь.
        </p>
      </div>

      {missing && <p role="status" style={{color:C.text, fontSize:'14px'}}>
        {completed === focus ? 'Документ не найден в доступном реестре. Повторите поиск.' : 'Обновляем реестр документов…'}
      </p>}
      {projectId && (readOnly || user?.role==='директор') && projectDocuments.some(d=>belongs(d) && (d.scanUrl || d.originalApprovalRequired)) &&
        <ControlOriginals key={projectId+':'+user.id+':'+user.role} projectId={projectId} director={!readOnly}
          fileSrc={fileSrc} docs={projectDocuments.filter(belongs)}/>}
      {projectId && showAmounts && ['директор', 'зам_директора', 'бухгалтер'].includes(user?.role) &&
        <CustomerSettlementPanel project={{ id: projectId, companyId }} C={C} card={card} btnG={btnG} compact />}
      {projectId && !archiveView && (
        <LegalTemplateConstructor
          projectId={projectId}
          projectName={projectName}
          user={user}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          showPreview={showPreview}
          doPrint={doPrint}
          uploadPhoto={uploadPhoto}
          loadAll={loadAll}
          startOpen={false}
        />
      )}
      {projectId && !archiveView && !effectiveCustomerId
        && ['директор', 'зам_директора'].includes(projectWriteRole) && (
        <div role="region" aria-label="Карточка заказчика объекта"
          style={{...card, padding: '12px 14px', marginBottom: '12px', border: '1.5px solid ' + C.warningBorder, backgroundColor: C.warningLight}}>
          <b style={{color: C.text}}>Сначала выберите карточку заказчика для объекта</b>
          <p style={{color: C.textSec, fontSize: '12px', margin: '5px 0 9px'}}>
            Без точной карточки нельзя зафиксировать договор и пройти цепочку КС: договор → публикация → подпись заказчика → подтверждение директора.
          </p>
          <ProjectCustomerSelect
            API={API}
            companyContext={companyContext}
            project={{id: projectId, companyId: companyId || companyContext?.selectedCompanyId, clientId: null, client: projectCustomerName}}
            onChange={saveCustomerLink}
            style={{...inp, marginBottom: 0}}
          />
          {customerLinkBusy && <p role="status" style={{margin: '6px 0 0', fontSize: '12px'}}>Сохраняем карточку заказчика…</p>}
          {customerLinkError && <p role="alert" style={{color: C.danger, margin: '6px 0 0', fontSize: '12px'}}>{customerLinkError}</p>}
        </div>
      )}
      <div style={{display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: '12px'}}>
        <div style={{display: 'flex', gap: 8}}>
          <button type="button" style={btnG} aria-pressed={!archiveView} onClick={() => setArchiveView(false)}>Активные</button>
          <button type="button" style={btnG} aria-pressed={archiveView} onClick={() => setArchiveView(true)}>Архив</button>
        </div>
        {!readOnly && !archiveView && <button onClick={toggleNewDocument} style={btnO}>
          <Plus size={14}/>Добавить документ
        </button>}
      </div>

      {!readOnly && showDocForm && (
        <div style={{...card, padding: '18px', marginBottom: '14px'}}>
          {newProjectDoc.revisesDocumentId&&<div style={{padding:'10px 12px',borderRadius:'10px',backgroundColor:C.accentLight,border:'1.5px solid '+C.accentBorder,color:C.text,fontSize:'12px',marginBottom:'12px'}}>Создаётся новая версия договора. Предыдущая подписанная версия останется в истории без изменений.</div>}
          <div className="grid-2-mobile-1" style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px'}}>
            <select value={newProjectDoc.side} onChange={e => setNewProjectDoc({...newProjectDoc, side: e.target.value,
              signStatus:isCustomerKsAct({...newProjectDoc,side:e.target.value})?'На подписи':newProjectDoc.signStatus,
              basisContractDocumentId:e.target.value==='customer'?newProjectDoc.basisContractDocumentId:null,
              journalVolumes: undefined})} style={{...inp, marginBottom: 0}}>
              <option value="customer">📁 С заказчиком</option>
              <option value="contractor">📁 С мастерами/бригадой</option>
            </select>
            <select value={newProjectDoc.docType} onChange={e => {
              const docType=e.target.value;
              const ks=['Акт КС-2','Акт КС-3'].includes(docType) && newProjectDoc.side==='customer';
              setNewProjectDoc({...newProjectDoc,docType,signStatus:ks?'На подписи':newProjectDoc.signStatus,
                basisContractDocumentId:ks?(newProjectDoc.basisContractDocumentId || (customerContracts.length===1?customerContracts[0].id:null)):null,
                journalVolumes: docType==='Акт КС-2' && newProjectDoc.side==='customer' ? newProjectDoc.journalVolumes : undefined});
            }} style={{...inp, marginBottom: 0}}>
              {DOC_TYPES.filter(t => showAmounts || !isCustomerKsAct({side:newProjectDoc.side,docType:t}))
                .map(t => <option key={t}>{t}</option>)}
            </select>
            <input placeholder="Номер" value={newProjectDoc.number} onChange={e => setNewProjectDoc({...newProjectDoc, number: e.target.value})} style={{...inp, marginBottom: 0}}/>
            <input type="date" value={newProjectDoc.docDate} onChange={e => setNewProjectDoc({...newProjectDoc, docDate: e.target.value})} style={{...inp, marginBottom: 0}}/>
            <input placeholder="Контрагент (ФИО / организация)" value={newProjectDoc.counterparty} onChange={e => { setCustomerDefault(false); setNewProjectDoc({...newProjectDoc, counterparty: e.target.value}); }} style={{...inp, marginBottom: 0}}/>
            <select value={newProjectDoc.signStatus} onChange={e => setNewProjectDoc({...newProjectDoc, signStatus: e.target.value})} style={{...inp, marginBottom: 0}}>
              {SIGN_STATUSES.filter(t => t !== 'Подписан' || !isCustomerKsAct(newProjectDoc)).map(t => <option key={t}>{t}</option>)}
            </select>
            {showAmounts && isCustomerKsAct(newProjectDoc) && (
              <label style={{gridColumn:'span 2',color:C.text,fontSize:'12px'}}>
                Загрузите экземпляр с обеими подписями. Директор подтвердит КС-2 и включит их в КС-3. Поступление учитывается только по КС-3.<br/>
                Договор-основание
                <select aria-label="Договор-основание" value={newProjectDoc.basisContractDocumentId || ''}
                  onChange={e => setNewProjectDoc({...newProjectDoc,basisContractDocumentId:e.target.value ? Number(e.target.value) : null})}
                  style={{...inp,margin:'5px 0 0'}}>
                  <option value="">Выберите подписанный договор</option>
                  {customerContracts.map(contract => <option key={contract.id} value={contract.id}>
                    {contract.number ? 'Договор № '+contract.number : 'Договор #'+contract.id}{contract.contractVersion ? ' · версия '+contract.contractVersion : ''}
                  </option>)}
                </select>
                <span style={{display:'block',color:C.textMuted,fontSize:'10px',marginTop:'4px'}}>
                  Стороны КС будут взяты из этой подписанной версии и больше не изменятся.
                </span>
              </label>
            )}
            {showAmounts && newProjectDoc.docType==='Акт КС-2' && newProjectDoc.side==='customer' &&
              <fieldset style={{gridColumn:'span 2',border:'1px solid '+C.border,borderRadius:8,padding:10,fontSize:12}}>
                <legend>Ранее включённые и доступные объёмы</legend>
                {!journalReady && <p style={{margin:0}}>Загружается полный журнал объекта…</p>}
                {journalReady && !remainingWorks.length && <p style={{margin:0}}>Нет свободного принятого объёма. Отмена черновика КС-2 освобождает объём.</p>}
                {remainingWorks.map(row => {
                  const picked = selectedVolumes.find(item => Number(item.journalId)===Number(row.id));
                  return <div key={row.id} style={{display:'flex',gap:8,alignItems:'center',marginTop:6,flexWrap:'wrap'}}>
                    <label style={{display:'inline-flex',gap:6,alignItems:'center'}}>
                      <input type="checkbox" checked={Boolean(picked)} onChange={e => {
                        const next = e.target.checked
                          ? [...selectedVolumes.filter(item => Number(item.journalId)!==Number(row.id)),
                            {journalId:Number(row.id), quantity:row.remainingQuantity}]
                          : selectedVolumes.filter(item => Number(item.journalId)!==Number(row.id));
                        setNewProjectDoc({...newProjectDoc, journalVolumes: next});
                      }}/>
                      {(row.description || row.estimateItemName || ('Работа № '+row.id))
                        + ' · принято ' + row.acceptedQuantity + ' ' + (row.unit || '')
                        + ' · уже в КС-2 ' + row.occupiedQuantity
                        + ' · доступно ' + row.remainingQuantity}
                    </label>
                    {picked && <input aria-label={'Объём работы № '+row.id} inputMode="decimal"
                      value={picked.quantity} style={{...inp, width:90, margin:0}}
                      onChange={e => setNewProjectDoc({...newProjectDoc, journalVolumes: selectedVolumes.map(item =>
                        Number(item.journalId)===Number(row.id) ? {...item, quantity: e.target.value} : item)})}/>}
                  </div>;
                })}
              </fieldset>}
            {showAmounts && isCustomerKsAct(newProjectDoc) && <label style={{gridColumn:'span 2',fontSize:13}}>
              Сумма за отчётный период, ₽
              <input aria-label="Сумма за отчётный период, ₽" inputMode="decimal" placeholder="0,00"
                value={newProjectDoc.amount ?? ''} style={{...inp,margin:'4px 0 0'}}
                onChange={e=>setNewProjectDoc({...newProjectDoc,amount:e.target.value})}/>
            </label>}
          </div>
          <input placeholder="Примечание" value={newProjectDoc.notes} onChange={e => setNewProjectDoc({...newProjectDoc, notes: e.target.value})} style={{...inp, marginTop: '10px'}}/>
          <div style={{display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px', flexWrap: 'wrap'}}>
            <label style={{...btnG, cursor: 'pointer', margin: 0}}>
              <Upload size={14}/>{uploadingDoc ? 'Загрузка...' : (newProjectDoc.scanUrl ? '✅ Скан загружен' : '📎 Загрузить скан')}
              <input type="file" style={{display: 'none'}} onChange={e => uploadNewScan(e.target.files[0])}/>
            </label>
            {newProjectDoc.scanUrl && <a href={fileSrc(newProjectDoc.scanUrl)} target="_blank" rel="noreferrer" style={{fontSize: '12px', color: C.accent}}>посмотреть</a>}
          </div>
          <DocumentRecognitionPanel
            key={[companyId, projectId, newProjectDoc.revisesDocumentId, newProjectDoc.side].join(':')}
            API={API}
            C={C}
            card={card}
            inp={inp}
            btnG={btnG}
            btnO={btnO}
            btnB={btnB}
            uploadPhoto={uploadPhoto}
            fileSrc={fileSrc}
            projectId={projectId}
            projectName={projectName}
            context="project-contract-documents"
            entityType="project_document"
            currentFields={customerDefault && newProjectDoc.counterparty === projectCustomerName
              ? {...newProjectDoc, counterpartyDefault:true} : newProjectDoc}
            onApplyProjectDocument={patch => setNewProjectDoc(prev => {
              const next = {...prev};
              Object.entries(patch || {}).forEach(([key, value]) => {
                if (key === 'counterparty' && customerDefault && next[key] === projectCustomerName) next[key] = value;
                else if (next[key] === undefined || next[key] === null || next[key] === '') next[key] = value;
              });
              return next;
            })}
          />
          {docError && <p role="alert" style={{color: C.danger, fontSize: '12px'}}>{docError}</p>}
          <div style={{alignItems:'center',flexWrap:'wrap',display: 'flex', gap: '8px', marginTop: '12px'}}>
            <SubmitButton onClick={saveDocument} style={btnO}><Check size={14}/>Сохранить</SubmitButton>
            <button onClick={cancelNewDocument} style={btnG}><X size={14}/>Отмена</button>
          </div>
        </div>
      )}

      {linked.length>0 && <section style={{...card,padding:16,marginBottom:12}}>
        <b>Связанные документы объекта ({linked.length})</b>
        {linked.map(item=><div key={item.kind+':'+item.id}
          ref={item === focusedContract ? contractRow : null}
          tabIndex={item === focusedContract ? -1 : undefined}
          style={{padding:'8px 0',borderBottom:'1px solid '+C.border,overflowWrap:'anywhere',
            outline:item === focusedContract ? '2px solid ' + (C.accent || '#06715c') : undefined}}>
          {item.kind} № {item.number || item.contractNumber || item.actNumber ||
            (item.kind === 'Договор бригады' ? 'БР-' + item.id : item.id)}
          {[displayDueDate(item.contractDate || item.date || item.periodEnd),item.status || item.signStatus].filter(Boolean).map((value,index)=>
            <span key={index}> · {value}</span>)}
        </div>)}
      </section>}
      {GROUPS.map(group => {
        const scoped = projectDocuments.filter(d => belongs(d) && d.side === group.key);
        const docs = scoped.filter(d => Boolean(d.archivedAt) === archiveView);

        return (
          <div key={group.key} style={{...card, padding: '16px', marginBottom: '12px'}}>
            <b style={{color: C.text, fontSize: '14px', display: 'block', marginBottom: '10px'}}>
              {group.label} <span style={{color: C.textMuted, fontWeight: '400', fontSize: '12px'}}>({docs.length})</span>
            </b>
            {docs.length === 0 ? (
              <p style={{color: C.textMuted, fontSize: '12px', margin: 0}}>Документов пока нет. Для первой записи нажмите «Добавить документ».</p>
            ) : docs.map(doc => {
              const signed = doc.signStatus === 'Подписан' && doc.scanUrl;

              return (
                <div key={doc.id} id={'project-document-' + doc.id} tabIndex={-1}
                  role="group" aria-labelledby={'project-document-title-' + doc.id}
                  style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '8px 0', borderBottom: '1px solid ' + C.border, flexWrap: 'wrap',
                    outline: doc === focused
                      ? '2px solid ' + (C.accent || '#f97316') : undefined}}>
                  <div role="group" aria-label="Сведения о документе"
                    style={{flexGrow: 1, flexBasis: '24rem', minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.45}}>
                    <b id={'project-document-title-' + doc.id} style={{fontSize: '14px', color: C.text}}>{doc.docType}{doc.number ? ' № ' + doc.number : ''}{doc.contractVersion ? ' · версия ' + doc.contractVersion : ''}{doc.contentVersion ? ' · ред. ' + doc.contentVersion : ''}</b>
                    <p style={{color: C.textSec, margin: '2px 0', fontSize: '13px'}}>{[displayDueDate(doc.docDate), doc.counterparty, doc.notes, doc.reviewStatus].filter(Boolean).join(' · ') || '—'}</p>
                    {doc.reviewReason && <p style={{color: C.warning, margin: '2px 0', fontSize: '13px'}}>Возврат: {doc.reviewReason}{doc.reviewDueAt ? ' · срок ' + displayDueDate(doc.reviewDueAt) : ''}</p>}
                    {showAmounts&&isCustomerKsAct(doc)&&doc.amount!=null&&<p style={{fontSize:12,margin:'4px 0'}}>За период {rubles(doc.amount)}</p>}
                    {showAmounts&&doc.docType==='Акт КС-2'&&(doc.ks2Volumes||[]).length>0&&
                      <p style={{fontSize:12,margin:'4px 0'}}>Включены объёмы журнала {doc.ks2Volumes.map(row=>'№ '+row.journalId+' · '+row.quantity).join(', ')}</p>}
                    {showAmounts&&isKs3(doc)&&doc.partySnapshot?.includedKs2?.length>0&&
                      <p style={{fontSize:12,margin:'4px 0'}}>Включены КС-2 {doc.partySnapshot.includedKs2.map(d=>'№ '+(d.number||d.documentId)+' на '+rubles(d.amount)).join(', ')}</p>}
                    {doc.partySnapshot&&<p style={{color:C.success,margin:'3px 0 0',fontSize:'10px',fontWeight:700}}>{doc.partySnapshot.documentKind==='customerWorkAct'?'Стороны и договор-основание зафиксированы':'Реквизиты сторон зафиксированы'}</p>}
                    {doc.partySnapshot?.contractBasis&&<p style={{color:C.textMuted,margin:'2px 0 0',fontSize:'10px'}}>По договору {doc.partySnapshot.contractBasis.number?'№ '+doc.partySnapshot.contractBasis.number:'#'+doc.partySnapshot.contractBasis.documentId}{doc.partySnapshot.contractBasis.version?' · версия '+doc.partySnapshot.contractBasis.version:''}</p>}
                  </div>
                  <span style={{
                    padding: '2px 8px',
                    borderRadius: '10px',
                    fontSize: '10px',
                    fontWeight: '600',
                    backgroundColor: signed ? C.successLight : C.warningLight,
                    color: signed ? C.success : C.warning
                  }}>
                    {signed ? '✅ Подписан' : doc.scanUrl ? '📎 Скан есть' : '⏳ ' + doc.signStatus}
                  </span>
                  {typeof createAiTask === 'function' && (
                    <button type="button" style={{...btnG, padding: '4px 8px', fontSize: '11px'}}
                      onClick={() => openOrCreateSourceAssignment({
                        createAiTask, navigateTo, setAssignmentLink, user, companyId: companyId || doc.companyId,
                        payload: sourceAssignmentPayload({
                          projectName,
                          title: 'Документ ' + (doc.docType || '') + (doc.number ? ' №' + doc.number : ''),
                          description: [doc.counterparty, doc.notes, doc.contractVersion ? 'версия ' + doc.contractVersion : ''].filter(Boolean).join(' · '),
                          assignedRole: user?.role === 'директор' ? 'прораб' : (user?.role || 'прораб'),
                          assignedTo: '',
                          dueDate: '',
                          sourceType: 'document',
                          sourceId: doc.id,
                          documentId: doc.id,
                        }),
                      })}>Поручение</button>
                  )}
                  {!readOnly && doc.scanUrl && (
                    <a href={fileSrc(doc.scanUrl)} target="_blank" rel="noreferrer" style={{...btnB, padding: '4px 8px', fontSize: '11px', textDecoration: 'none'}}>
                      <Eye size={11}/>Скан
                    </a>
                  )}
                  {!readOnly && !archiveView && !doc.scanUrl && !doc.partySnapshot && doc.signStatus !== 'Подписан' && (
                    <label style={{...btnG, padding: '4px 8px', fontSize: '11px', cursor: 'pointer', margin: 0}}>
                      📎
                      <input type="file" style={{display: 'none'}} onChange={e => uploadExistingScan(doc, e.target.files[0])}/>
                    </label>
                  )}
                  {!readOnly&&!archiveView&&doc.partySnapshot&&isCustomerContract(doc)&&<SubmitButton type="button" onClick={()=>createNextVersion(doc)} style={{...btnG,padding:'4px 8px',fontSize:'11px'}}>Новая версия</SubmitButton>}
                  {!readOnly&&!archiveView&&['Черновик','Возвращён',undefined,''].includes(doc.reviewStatus)&&
                    <SubmitButton type="button" onClick={()=>postLifecycle(doc,'/submit',{contentVersion:doc.contentVersion||1})} style={{...btnG,padding:'4px 8px',fontSize:'11px'}}>На согласование</SubmitButton>}
                  {canApprove&&!archiveView&&doc.reviewStatus==='На согласовании'&&<>
                    <SubmitButton type="button" onClick={()=>postLifecycle(doc,'/review',{decision:'approve',contentVersion:doc.contentVersion||1})} style={{...btnO,padding:'4px 8px',fontSize:'11px'}}>Согласовать</SubmitButton>
                    <button type="button" style={{...btnG,padding:'4px 8px',fontSize:'11px'}} onClick={()=>setReturnDraft({id:doc.id,contentVersion:doc.contentVersion||1,reason:'',dueAt:''})}>Вернуть</button>
                  </>}
                  {canApprove&&!archiveView&&doc.reviewStatus==='На согласовании'&&returnDraft?.id===doc.id&&returnDraft.contentVersion===(doc.contentVersion||1)&&<div style={{flexBasis:'100%',display:'flex',gap:8,flexWrap:'wrap'}}>
                    <input aria-label="Причина возврата" placeholder="Причина возврата" value={returnDraft.reason} onChange={e=>setReturnDraft({...returnDraft,reason:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input aria-label="Срок доработки" type="date" value={returnDraft.dueAt} onChange={e=>setReturnDraft({...returnDraft,dueAt:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <SubmitButton type="button" onClick={async()=>{if(await postLifecycle(doc,'/review',{decision:'return',reason:returnDraft.reason,dueAt:returnDraft.dueAt,...(doc.createdByUserId?{assigneeId:doc.createdByUserId}:{}),contentVersion:doc.contentVersion||1})) setReturnDraft(null);}} style={{...btnO,padding:'4px 8px',fontSize:'11px'}}>Отправить возврат</SubmitButton>
                  </div>}
                  {canApprove&&!archiveView&&(doc.signStatus==='Подписан'||doc.reviewStatus==='Согласован')&&
                    <SubmitButton type="button" onClick={()=>postLifecycle(doc,'/archive',{})} style={{...btnG,padding:'4px 8px',fontSize:'11px'}}>В архив</SubmitButton>}
                  {canApprove&&archiveView&&
                    <SubmitButton type="button" onClick={()=>postLifecycle(doc,'/archive',{restore:true})} style={{...btnG,padding:'4px 8px',fontSize:'11px'}}>Вернуть из архива</SubmitButton>}
                  {!readOnly&&!archiveView&&doc.scanUrl&&!doc.partySnapshot&&doc.signStatus!=='Подписан'&&(
                    isCustomerKsAct(doc)&&user?.role!=='директор'
                      ? <span style={{fontSize:'12px'}}>Ожидает проверки директора</span>
                      : isKs3(doc) ? <Ks3Review key={doc.id+':'+doc.scanUrl} doc={doc} documents={scoped}
                          confirmSigned={confirmSigned} fileSrc={fileSrc} btnO={btnO} C={C}/>
                      : <SubmitButton type="button" onClick={()=>confirmSigned(doc)} style={{...btnO,padding:'5px 9px',fontSize:'12px'}}>
                          {isCustomerKsAct(doc)?'Подтвердить обе подписи':'Подтвердить подпись'}
                        </SubmitButton>)}
                  {isCustomerKsAct(doc)&&doc.partySnapshot?.bothSignaturesVerified&&
                    <span style={{fontSize:'12px'}}>Обе подписи проверил директор · {doc.partySnapshot.frozenBy?.name}</span>}
                  {!readOnly&&!archiveView&&!doc.partySnapshot&&doc.signStatus!=='Подписан'&&<button aria-label="Удалить запись" title="Удалить запись" onClick={() => deleteDocument(doc.id)} style={{...btnR, padding: '4px 8px'}}><Trash2 size={11}/></button>}
                  {canReadReviewHistory&&Number(user?.id)>0&&Number(companyId)>0&&Number(projectId)>0
                    &&Number(doc.id)>0&&Number(doc.companyId??doc.company_id)===Number(companyId)
                    &&Number(doc.projectId??doc.project_id)===Number(projectId)&&
                    <DocumentReviewHistory key={[user.id,user.role,companyId,projectId,doc.id,doc.contentVersion,doc.reviewStatus,doc.archivedAt,doc.reviewReason,doc.reviewDueAt].join(':')}
                      doc={doc} user={user} C={C} btnG={btnG}/>}

                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
