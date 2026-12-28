import React, {useLayoutEffect, useRef, useState} from 'react';
import {buildWaybillDraft, waybillCompanyId} from '../utils/print/waybillDraft';

export default function WaybillPrintPanel({API, companyContext, user, card, button, showPreview}) {
  const companyId = waybillCompanyId(companyContext);
  const scope = JSON.stringify([companyId, companyContext?.selectedCompany?.role, user?.id]);
  const request = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useLayoutEffect(() => {
    setBusy(false);
    setError(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [scope]);

  if (!companyId) return null;
  const open = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(false);
    try {
      const response = await fetch(API + '/company-requisites', {
        headers: {'X-Company-Mode':'company', 'X-Company-Id':String(companyId)},
        cache: 'no-store', signal: controller.signal,
      });
      if (!response.ok) throw new Error('company profile unavailable');
      const profile = await response.json();
      if (controller.signal.aborted || request.current !== controller) return;
      const draft = buildWaybillDraft(companyContext, profile);
      if (!draft) throw new Error('company profile incomplete');
      showPreview(draft, 'Путевой лист — бланк');
    } catch {
      if (!controller.signal.aborted && request.current === controller) setError(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  return <section style={{...card, marginBottom: 16, padding: 16}}>
    <b>Транспорт и техника</b>
    <p>Путевой лист для заполнения и печати. Сведения о ТС, водителях и осмотрах вносятся вручную.</p>
    <button type="button" style={{...button, minHeight:44, maxWidth:'100%', whiteSpace:'normal'}}
      disabled={busy} onClick={open}>{busy ? 'Загрузка реквизитов…' : 'Путевой лист — бланк'}</button>
    {error && <p role="alert">Не удалось получить подтверждённые реквизиты выбранной компании. Проверьте настройки и повторите.</p>}
  </section>;
}
