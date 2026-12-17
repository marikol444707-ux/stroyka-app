const PHOTO_UPLOAD_LIMIT_BYTES = 50 * 1024 * 1024;
const PHOTO_UPLOAD_TIMEOUT_MS = 60000;

export function photoUploadErrorMessage({status = 0, detail = '', aborted = false, tooLarge = false} = {}) {
  if (tooLarge || status === 413) {
    return 'Фото слишком большое. Снимите ещё раз или выберите снимок поменьше и повторите.';
  }
  if (aborted || status === 408 || status === 504) {
    return 'Загрузка фото не завершилась. Проверьте связь и повторите.';
  }
  const text = String(detail || '').trim();
  if (text) return text;
  return 'Не удалось загрузить фото. Проверьте связь и повторите.';
}

async function readUploadDetail(response) {
  try {
    const data = await response.json();
    if (typeof data?.detail === 'string') return data.detail;
    if (typeof data?.detail?.message === 'string') return data.detail.message;
  } catch {
    return '';
  }
  return '';
}

export const createUploadActions = ({
  API,
  activePage,
  activeProjectTab,
  expandedProject,
  masterProjectId,
  projects,
}) => {
  const uploadPhoto = async (file, meta = {}) => {
    const projectScoped = meta.projectScoped !== false;
    const projectFromExpanded = projectScoped
      ? (projects || []).find(pr => String(pr.id) === String(expandedProject))?.name || ''
      : '';
    const projectFromMaster = projectScoped
      ? (projects || []).find(pr => String(pr.id) === String(masterProjectId))?.name || ''
      : '';
    const projectName = projectScoped
      ? meta.projectName || meta.project || projectFromExpanded || projectFromMaster || ''
      : '';
    const explicitProjectId = projectScoped ? meta.projectId || meta.project_id || '' : '';
    const projectMatches = (projects || []).filter(pr => String(pr.name || '') === String(projectName));
    const projectId = explicitProjectId || (projectMatches.length === 1 ? projectMatches[0].id : '');
    const context = meta.context || activeProjectTab || activePage || 'general';
    const fd = new FormData();
    fd.append('file', file);
    if (meta.supplierOfferId) fd.append('supplierOfferId', String(meta.supplierOfferId));
    if (projectName) fd.append('projectName', projectName);
    if (projectId) fd.append('projectId', String(projectId));
    if (context) fd.append('context', context);
    const surfaceError = meta.surfaceError === true;
    if (surfaceError && Number(file?.size) > PHOTO_UPLOAD_LIMIT_BYTES) {
      throw new Error(photoUploadErrorMessage({tooLarge: true}));
    }
    const controller = surfaceError ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), PHOTO_UPLOAD_TIMEOUT_MS) : 0;
    try {
      const uploadPath = meta.supplierOfferId ? '/supplier-offers/' + meta.supplierOfferId + '/files' : '/upload-photo';
      const headers = meta.companyId ? {'X-Company-Id':String(meta.companyId),'X-Company-Mode':'company'} : undefined;
      const res = await fetch(API + uploadPath, {
        method: 'POST',
        body: fd,
        ...(headers ? {headers} : {}),
        ...(controller ? {signal: controller.signal} : {}),
      });
      if (res.ok === false) {
        if (!surfaceError) return '';
        throw new Error(photoUploadErrorMessage({status: res.status, detail: await readUploadDetail(res)}));
      }
      const data = await res.json();
      return data.contentUrl || data.url;
    } catch (error) {
      if (!surfaceError) return '';
      if (error?.name === 'AbortError') throw new Error(photoUploadErrorMessage({aborted: true}));
      if (error instanceof Error && error.name === 'Error' && error.message) throw error;
      throw new Error(photoUploadErrorMessage());
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const uploadMultiplePhotos = async (files, meta = {}) => {
    const urls = [];
    for (const f of Array.from(files || [])) {
      const u = await uploadPhoto(f, meta);
      if (u) urls.push(u);
    }
    return urls.join(',');
  };

  const appendPhotos = async (existing, files, meta = {}) => {
    if (meta.surfaceError !== true) {
      const added = await uploadMultiplePhotos(files, meta);
      if (!added) return existing || '';
      return existing ? existing + ',' + added : added;
    }
    const added = [];
    let failure = null;
    for (const file of Array.from(files || []).filter(Boolean)) {
      try {
        const url = await uploadPhoto(file, meta);
        if (!url) throw new Error(photoUploadErrorMessage());
        added.push(url);
      } catch (error) {
        failure = error instanceof Error ? error : new Error(photoUploadErrorMessage());
        break;
      }
    }
    const next = added.length
      ? (existing ? existing + ',' + added.join(',') : added.join(','))
      : (existing || '');
    if (failure) {
      failure.partialValue = next;
      failure.remainingFiles = Array.from(files || []).filter(Boolean).slice(added.length);
      throw failure;
    }
    return next;
  };

  return {
    appendPhotos,
    uploadMultiplePhotos,
    uploadPhoto,
  };
};
