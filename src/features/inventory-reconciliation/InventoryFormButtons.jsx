import React, { useLayoutEffect, useRef, useState } from 'react';
import { PREVIEW_INVALIDATED } from '../../hooks/usePreviewInvalidation';
import { buildInventoryForm, inventoryForms } from './inventoryForms';

export default function InventoryFormButtons({ API, companyContext, inventoryId, data, legacy, showPreview, disabled, style }) {
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const request = useRef(null);
  const companyId = companyContext?.mode === 'company' ? Number(companyContext.selectedCompanyId) : null;

  useLayoutEffect(() => {
    const cancel = () => {
      request.current?.abort();
      request.current = null;
    };
    setLoading(false);
    setMessage('');
    return cancel;
  }, [companyId, inventoryId]);

  if (!showPreview || !Number.isSafeInteger(companyId) || companyId <= 0) return null;
  const open = async form => {
    if (request.current || disabled) return;
    setMessage('');
    let source = data;
    if (legacy) {
      if (Number(legacy.company_id ?? legacy.companyId) !== companyId ||
          !Number.isSafeInteger(Number(inventoryId)) || Number(inventoryId) <= 0) {
        setMessage('Проверьте выбранную компанию и номер ведомости.');
        return;
      }
      const controller = new AbortController();
      request.current = controller;
      const invalidate = () => {
        controller.abort();
        request.current = null;
        setLoading(false);
      };
      window.addEventListener(PREVIEW_INVALIDATED, invalidate, {signal: controller.signal});
      setLoading(true);
      try {
        const response = await fetch(API + '/inventory/' + inventoryId + '/items', {
          cache: 'no-store', signal: controller.signal,
          headers: { 'X-Company-Mode':'company', 'X-Company-Id': String(companyId) },
        });
        if (!response.ok || response.redirected) throw new Error();
        const rows = await response.json();
        if (controller.signal.aborted) return;
        source = { inventory: { ...legacy, legacy: true }, rows };
      } catch {
        if (!controller.signal.aborted) setMessage('Не удалось получить позиции ведомости. Повторите загрузку.');
        return;
      } finally {
        window.removeEventListener(PREVIEW_INVALIDATED, invalidate);
        if (request.current === controller) {
          request.current = null;
          setLoading(false);
        }
      }
    }
    try {
      showPreview(buildInventoryForm(form.id, source, companyId, inventoryId), form.label);
    } catch (error) {
      setMessage(error.message);
    }
  };

  return <>
    {inventoryForms.map(form => <button key={form.id} type="button" disabled={disabled || loading}
      style={style} onClick={() => open(form)}>{form.label}</button>)}
    {loading && <span role="status">Загрузка позиций…</span>}
    {message && <span role="alert">{message}</span>}
  </>;
}
