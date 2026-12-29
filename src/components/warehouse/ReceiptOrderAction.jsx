import {useLayoutEffect, useRef, useState} from 'react';
import {API} from '../../api';
import {PREVIEW_INVALIDATED} from '../../hooks/usePreviewInvalidation';
import {buildReceiptOrder, receiptOrderAvailability, receiptOrderNeedsHeader,
  validReceiptOrderHeader} from '../../utils/print/receiptOrder';

export default function ReceiptOrderAction({invoice, companyContext, reconstructed, showPreview,
  disabled = false, buttonStyle, mutedColor}) {
  const {visible, reason} = receiptOrderAvailability(invoice, companyContext, {reconstructed});
  const [proposal, setProposal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const pending = useRef(null);
  const companyId = companyContext?.selectedCompanyId;
  const invoiceId = invoice?.id;
  const role = companyContext?.selectedCompany?.role;
  const scope = JSON.stringify([companyId, invoiceId, invoice?.companyId, invoice?.company_id, role, visible, reason, disabled]);
  useLayoutEffect(() => {
    const clear = () => {
      pending.current?.abort();
      pending.current = null;
      setProposal(null);
      setBusy(false);
      setNotice('');
    };
    clear();
    window.addEventListener(PREVIEW_INVALIDATED, clear);
    return () => {
      window.removeEventListener(PREVIEW_INVALIDATED, clear);
      pending.current?.abort();
      pending.current = null;
    };
  }, [scope]);
  if (!showPreview || !visible) return null;
  const title = 'Приходный ордер М-4';
  const needsHeader = receiptOrderNeedsHeader(invoice);
  const path = API + '/warehouse-invoices/' + encodeURIComponent(invoiceId) + '/receipt-order-header';
  const headers = {'X-Company-Mode':'company','X-Company-Id':String(companyId)};
  const print = snapshot => showPreview(buildReceiptOrder(invoice, companyContext, snapshot), title);
  const request = async (action, expected) => {
    if (disabled || reason || pending.current) return;
    setNotice('');
    if (action !== 'confirm') setProposal(null);
    if (action === 'print' && !needsHeader) {
      print();
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    const current = () => pending.current === controller && !controller.signal.aborted;
    let responseReceived = false;
    try {
      const options = {headers, signal:controller.signal, cache:'no-store'};
      if (action === 'confirm') {
        options.method = 'POST';
        options.headers = {...headers, 'Content-Type':'application/json'};
        options.body = JSON.stringify({confirm:true, expected});
      }
      const response = await fetch(path, options);
      responseReceived = true;
      if (!current()) return;
      if (!response.ok) {
        // The optional snapshot service may be unavailable on older schemas.
        // Never substitute live profile data or mask a server refusal.
        if (action === 'print' && response.status === 503) {
          setNotice('Закреплённая шапка недоступна. Открыта неполная форма из исходного прихода.');
          print();
          return;
        }
        throw new Error('Не удалось получить или закрепить реквизиты. Откройте форму заново.');
      }
      const data = await response.json();
      if (!current()) return;
      if (data?.snapshot) {
        if (!validReceiptOrderHeader(invoice, companyContext, data.snapshot)) throw new Error('Шапка М-4 требует сверки.');
        setProposal(null);
        print(data.snapshot);
      } else if (action === 'print') {
        print();
      } else if (action === 'review' && validReceiptOrderHeader(invoice, companyContext, data?.proposal)) {
        setProposal({scope, value:data.proposal});
      } else {
        setProposal(null);
        setNotice('Подходящие реквизиты не подтверждены. Проверьте профиль и исходный документ; неполная форма остаётся доступной.');
      }
    } catch (error) {
      if (current()) {
        setProposal(null);
        if (action === 'print' && !responseReceived) {
          setNotice('Закреплённая шапка недоступна. Открыта неполная форма из исходного прихода.');
          print();
        } else {
          setNotice(error?.message || 'Не удалось получить реквизиты М-4.');
        }
      }
    } finally {
      if (current()) {
        pending.current = null;
        setBusy(false);
      }
    }
  };
  const reviewed = proposal?.scope === scope ? proposal.value : null;
  return (
    <div style={{display:'inline-flex', flexDirection:'column', gap:3, maxWidth:'100%', minWidth:0}}>
      <button type="button" aria-label="Приходный ордер М-4" disabled={disabled || busy || Boolean(reason)}
        title={reason || 'Печать приходного ордера М-4'}
        onClick={() => request('print')}
        style={{...buttonStyle, opacity:reason ? 0.6 : undefined, whiteSpace:'normal'}}>
        Приходный ордер М-4
      </button>
      {!reason && needsHeader && <button type="button" disabled={disabled || busy}
        onClick={() => request('review')} style={{...buttonStyle, whiteSpace:'normal'}}>
        Проверить реквизиты М-4
      </button>}
      {reviewed && !reason && <div style={{fontSize:12, overflowWrap:'anywhere', maxWidth:260}}>
        <p>Проверьте шапку для прихода № {invoice.number || invoiceId}. После подтверждения её нельзя заменить текущим профилем.</p>
        <p>Организация: {reviewed.name}<br/>ИНН: {reviewed.inn}<br/>ОКПО: {reviewed.okpo}</p>
        <button type="button" disabled={disabled || busy} onClick={() => request('confirm', reviewed)}
          style={{...buttonStyle, whiteSpace:'normal'}}>Закрепить и открыть М-4</button>
        <button type="button" disabled={busy} onClick={() => setProposal(null)}>Отмена</button>
      </div>}
      {busy && <span role="status">Загружаем реквизиты…</span>}
      {notice && <span role="alert" style={{fontSize:11,maxWidth:260,overflowWrap:'anywhere'}}>{notice}</span>}
      {reason && <span style={{color:mutedColor, fontSize:11, maxWidth:220, overflowWrap:'anywhere'}}>{reason}</span>}
    </div>
  );
}
