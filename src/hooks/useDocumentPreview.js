import {useLayoutEffect, useRef} from 'react';
import {qualityJournalOwnerId} from '../utils/projectObjectLinksUtils';
import {qualityJournalScopeKey} from '../utils/qualityJournalScope';
import {getQualityJournalRevision} from '../utils/qualityJournalEvents';
import {journalScopeKey} from './useJournalMutation';
import {PREVIEW_INVALIDATED} from './usePreviewInvalidation';

// Existing string previews stay synchronous. New draft factories are executed
// only after a fresh, exact-company profile has been returned by the API.
export default function useDocumentPreview({API, user, companyContext, screenKey,
  setPreviewContent, setPreviewTitle, onError = message => window.alert(message)}) {
  const scope = qualityJournalScopeKey(companyContext, user);
  const pending = useRef(null);
  const cancel = () => {
    pending.current?.abort();
    pending.current = null;
  };
  useLayoutEffect(() => {
    const invalidate = () => {
      pending.current?.abort();
      pending.current = null;
    };
    window.addEventListener(PREVIEW_INVALIDATED, invalidate);
    return () => {
      window.removeEventListener(PREVIEW_INVALIDATED, invalidate);
      invalidate();
    };
  }, [scope, screenKey]);

  return async (content, title, source, reportError = onError) => {
    cancel();
    if (typeof content !== 'function') {
      setPreviewContent(content);
      setPreviewTitle(title);
      return;
    }
    const owner = qualityJournalOwnerId(source, 'companyId', 'company_id');
    if (!scope || !owner || owner !== Number(companyContext.selectedCompanyId)) {
      reportError('Выберите одну компанию с подтверждённой принадлежностью документа.');
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    const storageScope = journalScopeKey();
    const revision = getQualityJournalRevision();
    const current = () => pending.current === controller && !controller.signal.aborted
      && storageScope === journalScopeKey() && revision === getQualityJournalRevision();
    try {
      const response = await fetch(API + '/company-requisites', {
        headers: {'X-Company-Mode':'company','X-Company-Id':String(owner)},
        signal:controller.signal, cache:'no-store',
      });
      if (!response.ok) throw new Error('Не удалось загрузить реквизиты выбранной компании.');
      const profile = await response.json();
      if (!current()) return;
      if (qualityJournalOwnerId(profile, 'companyId', 'company_id') !== owner
        || !String(profile?.fullName || profile?.shortName || '').trim()
        || !/^\d{10}(?:\d{2})?$/.test(String(profile?.inn || '').trim())) {
        throw new Error('Реквизиты выбранной компании не подтверждены. Проверьте настройки.');
      }
      const html = content(profile);
      if (!current()) return;
      // The confirmed identity is already incorporated by the factory; the
      // modal must not substitute or re-read a mutable settings snapshot.
      setPreviewContent('<section class="document-owned-requisites">'+html+'</section>');
      setPreviewTitle(title);
    } catch (error) {
      if (current()) reportError(error?.message || 'Не удалось сформировать документ.');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  };
}
