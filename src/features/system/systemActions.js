import { AUDIT_LOG_PAGE_LIMIT } from '../../constants/appConfig';
import { buildPagedPath } from '../../utils/appRuntimeUtils';

export const createSystemActions = ({
  API,
  auditRequestRef,
  canReadAudit = true,
  setAuditLog,
  setShowSystemStatus,
  setSystemStatus,
  setSystemStatusLoading,
}) => {
  const openSystemStatus = async () => {
    setShowSystemStatus(true);
    setSystemStatusLoading(true);
    try {
      const res = await fetch(API + '/system-status');
      const data = await res.json().catch(() => ({ ok: false, error: 'bad_json' }));
      setSystemStatus(res.ok ? data : { ...data, ok: false, httpStatus: res.status });
    } catch (e) {
      setSystemStatus({ ok: false, error: e.message });
    } finally {
      setSystemStatusLoading(false);
    }
  };

  const loadAuditLog = async () => {
    const requestRef = auditRequestRef || { current: 0 };
    const requestId = ++requestRef.current;
    if (!canReadAudit) return;
    try {
      const data = await fetch(
        API + buildPagedPath('/audit-log', { limit: AUDIT_LOG_PAGE_LIMIT }),
      ).then((r) => (r.ok ? r.json() : []));
      if (requestId !== requestRef.current) return;
      setAuditLog(Array.isArray(data) ? data : []);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      setAuditLog([]);
    }
  };

  return {
    loadAuditLog,
    openSystemStatus,
  };
};
