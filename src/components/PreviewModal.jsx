import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {API} from '../api';
import {statementFile} from '../utils/print/statementExport';
import {waybillCompanyId} from '../utils/print/waybillDraft';
import {localEstimateCompanyAllows} from '../features/estimates/localEstimateDraft';
import { Printer, X } from 'lucide-react';
import {sanitizeDocumentHtml} from '../utils/safeHtml';
import { journalScopeKey } from '../hooks/useJournalMutation';
import { PREVIEW_INVALIDATED } from '../hooks/usePreviewInvalidation';
import { getQualityJournalRevision, QUALITY_JOURNAL_MUTATED } from '../utils/qualityJournalEvents';
import MobileEstimateSummary from './MobileEstimateSummary';
import './PreviewModal.css';

const complete = profile => Boolean(String(profile?.inn || '').trim() &&
  String(profile?.fullName || profile?.shortName || '').trim());

export default function PreviewModal({content, title, onClose, onPrint, companyRequisites, companyContext}) {
  const [opened] = useState(() => ({ scope: journalScopeKey(), revision: getQualityJournalRevision() }));
  const [blocked, setBlocked] = useState(false);
  const dialogRef = useRef(null);
  const closeButton = useRef(null);
  const invalid = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  const stale = opened.scope !== journalScopeKey() || opened.revision !== getQualityJournalRevision();
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    const nativeModal = typeof dialog.showModal === 'function';
    const escape = event => {
      if (event.key === 'Escape') close.current?.();
    };
    if (nativeModal) dialog.showModal();
    else {
      dialog.setAttribute('open', '');
      window.addEventListener('keydown', escape);
    }
    closeButton.current.focus({ preventScroll: true });
    const invalidate = () => {
      invalid.current = true;
      setBlocked(true);
      close.current?.();
    };
    const storageChanged = () => {
      if (opened.scope !== journalScopeKey()) invalidate();
    };
    if (stale) invalidate();
    window.addEventListener(QUALITY_JOURNAL_MUTATED, invalidate);
    window.addEventListener(PREVIEW_INVALIDATED, invalidate);
    window.addEventListener('storage', storageChanged);
    return () => {
      window.removeEventListener(QUALITY_JOURNAL_MUTATED, invalidate);
      window.removeEventListener(PREVIEW_INVALIDATED, invalidate);
      if (nativeModal) dialog.close();
      else {
        window.removeEventListener('keydown', escape);
        if (opener?.isConnected) opener.focus({ preventScroll: true });
      }
      window.removeEventListener('storage', storageChanged);
    };
  }, [opened, stale]);
  const print = () => {
    if (documentScopeBlocked || invalid.current || opened.scope !== journalScopeKey() || opened.revision !== getQualityJournalRevision()) {
      invalid.current = true;
      setBlocked(true);
      close.current?.();
      return;
    }
    onPrint?.(safeContent);
  };
  const safeContent = useMemo(
    () => sanitizeDocumentHtml(content),
    [content],
  );
  const localEstimate = useMemo(() => {
    if (!safeContent.includes('local-estimate-draft')) return null;
    const root = new DOMParser().parseFromString(safeContent, 'text/html').querySelector('section.local-estimate-draft');
    return root ? {companyId:root.dataset.companyId, estimateType:root.dataset.estimateKind} : null;
  }, [safeContent]);
  const waybill = useMemo(() => {
    if (!safeContent.includes('data-waybill-company-id=')) return null;
    const root = new DOMParser().parseFromString(safeContent, 'text/html').querySelector('section[data-waybill-company-id]');
    return root ? {companyId:root.dataset.waybillCompanyId} : null;
  }, [safeContent]);
  const waybillId = waybillCompanyId(companyContext);
  const documentScopeBlocked = Boolean(
    (localEstimate && !localEstimateCompanyAllows(companyContext, localEstimate.companyId, localEstimate.estimateType))
    || (waybill && (!waybillId || String(waybillId) !== waybill.companyId))
  );
  useLayoutEffect(() => {
    if (!documentScopeBlocked) return;
    invalid.current = true;
    setBlocked(true);
    close.current?.();
  }, [documentScopeBlocked]);
  const statement = safeContent.includes('<section class="signed-statement"') ||
    safeContent.startsWith('<section class="brigade-export">');
  // Some forms contain the confirmed party snapshot or their own requisites
  // warning. The current mutable profile is irrelevant to those documents.
  const ownRequisites = statement || safeContent.includes('class="document-owned-requisites"');
  const companyId = companyContext?.mode === 'company' ? Number(companyContext.selectedCompanyId) : null;
  const scopedProfile = Number(companyRequisites?.companyId) === companyId ? companyRequisites : null;
  const needsProfileCheck = !ownRequisites && companyId > 0 && !complete(scopedProfile);
  const [profileCheck,setProfileCheck] = useState(null);
  React.useEffect(()=>{
    if (!needsProfileCheck) return undefined;
    const controller = new AbortController();
    setProfileCheck(null);
    async function verify() {
      try {
        const response = await fetch(API+'/company-requisites',{
          headers:{'X-Company-Mode':'company','X-Company-Id':String(companyId)},
          signal:controller.signal,cache:'no-store',
        });
        if (!response.ok) throw new Error();
        const profile = await response.json();
        if (Number(profile?.companyId) !== companyId) throw new Error();
        if (!controller.signal.aborted) setProfileCheck({companyId,missing:!complete(profile)});
      } catch {
        if (!controller.signal.aborted) setProfileCheck({companyId,unavailable:true});
      }
    }
    verify();
    return ()=>controller.abort();
  },[companyId,needsProfileCheck]);
  const missingRequisites = !ownRequisites && (companyContext
    ? needsProfileCheck && profileCheck?.companyId===companyId && profileCheck.missing
    : companyRequisites && !complete(companyRequisites));
  const [downloading,setDownloading]=useState(false);
  const [downloadError,setDownloadError]=useState('');
  const latest=useRef(null);
  useLayoutEffect(()=>{
    latest.current=documentScopeBlocked ? null : safeContent;
    return ()=>{latest.current=null;};
  },[safeContent,documentScopeBlocked]);
  const download=async format=>{
    if (documentScopeBlocked || blocked || stale || invalid.current || downloading) return;
    setDownloading(true);
    setDownloadError('');
    try {
      const file=await statementFile(safeContent,format);
      if (invalid.current || latest.current!==safeContent || opened.scope!==journalScopeKey() ||
          opened.revision!==getQualityJournalRevision()) return;
      const href=URL.createObjectURL(file);
      const link=document.createElement('a');
      link.href=href;
      link.download=String(title || 'Документ').replace(/[^a-zа-яё0-9 _-]/gi,'_')+'.'+format;
      document.body.appendChild(link);
      try { link.click(); }
      finally { link.remove(); setTimeout(()=>URL.revokeObjectURL(href),30000); }
    } catch {
      setDownloadError('Не удалось сформировать файл. Попробуйте ещё раз.');
    } finally {
      setDownloading(false);
    }
  };
  const isEstimateSummary = safeContent.includes('class="eps-table"');
  const landscape = /data-print-layout="(?:torg12|upd|local-estimate)-landscape"/.test(safeContent);

  return (
    <dialog ref={dialogRef} className="document-preview-overlay" aria-modal="true" aria-label={title}
      onCancel={event => { event.preventDefault(); close.current?.(); }}
      style={{position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.6)',display:'flex',justifyContent:'center',alignItems:'center',zIndex:3000}}>
      <div className="document-preview-modal" style={{backgroundColor:'white',borderRadius:'16px',width:landscape?'1180px':'820px',maxWidth:'95%',maxHeight:'90vh',display:'flex',flexDirection:'column',boxShadow:'0 20px 60px rgba(0,0,0,0.2)'}}>
        <div className="document-preview-header" style={{padding:'16px 24px',borderBottom:'1px solid #e5e7eb',display:'flex',justifyContent:'space-between',alignItems:'center',backgroundColor:'#f9fafb',borderRadius:'16px 16px 0 0'}}>
          <b style={{color:'#111827',fontSize:'15px'}}>{isEstimateSummary ? 'Изменения сметы' : '📄 '+title}</b>
          <div className="document-preview-actions" style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'10px'}}>
            {(statement || localEstimate) && ['pdf','xlsx'].map(format=><button key={format} type="button"
              aria-label={'Скачать '+format.toUpperCase()} disabled={documentScopeBlocked || blocked || stale || downloading}
              onClick={()=>download(format)} style={{minWidth:56,borderRadius:8,border:'1px solid #94a3b8',
                backgroundColor:'white',color:'#154c70',fontWeight:700,cursor:'pointer'}}>{format.toUpperCase()}</button>)}
            <button aria-label="Распечатать" disabled={documentScopeBlocked || blocked || stale} onClick={print} style={{padding:'8px 20px',background:'linear-gradient(135deg,#f97316,#ea580c)',color:'white',border:'none',borderRadius:'8px',cursor:'pointer',fontSize:'14px',fontWeight:'600',display:'flex',alignItems:'center',gap:'6px'}}>
              <Printer size={14}/><span>Распечатать</span>
            </button>
            <button ref={closeButton} type="button" aria-label="Закрыть" onClick={onClose} style={{padding:'8px 16px',backgroundColor:'#6b7280',color:'white',border:'none',borderRadius:'8px',cursor:'pointer',display:'flex',alignItems:'center',gap:'6px'}}>
              <X size={14}/><span>Закрыть</span>
            </button>
          </div>
        </div>
        {missingRequisites &&
          <div role="alert" style={{background:'#fef3c7',color:'#78350f',padding:'10px 20px'}}>Заполните реквизиты компании в настройках перед печатью. Проверьте наименование и ИНН.</div>}
        {needsProfileCheck && profileCheck?.companyId===companyId && profileCheck.unavailable &&
          <p role="status">Не удалось проверить актуальные реквизиты компании. Сверьте данные документа.</p>}
        {downloadError && <p role="alert">{downloadError}</p>}
        <div className="document-preview-body" style={{flex:1,overflowY:'auto',overflowX:'auto',padding:'24px',backgroundColor:'white',borderRadius:'0 0 16px 16px',colorScheme:'light'}}>
          {documentScopeBlocked || blocked || stale
            ? <div role="alert">Предпросмотр устарел. Обновите данные и сформируйте документ заново.</div>
            : <>{isEstimateSummary && <MobileEstimateSummary content={safeContent}/>}<div className={isEstimateSummary ? 'estimate-summary-print-view' : landscape ? 'document-wide-scroll' : undefined} role={landscape?'region':undefined} aria-label={landscape?'Широкая таблица документа — горизонтальная прокрутка':undefined} tabIndex={landscape?0:undefined} style={{fontFamily:'Arial',fontSize:'12px',lineHeight:'1.6',color:'#111827'}} dangerouslySetInnerHTML={{__html:safeContent}}/></>}
        </div>
      </div>
    </dialog>
  );
}
