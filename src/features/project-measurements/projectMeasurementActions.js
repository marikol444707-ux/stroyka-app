import { confirmAction } from '../../utils/actionDialogs';
import { checkedWrite } from '../../utils/checkedWrite';
import { createMeasurementDocForm } from './projectMeasurementInitialForms';

const alertMessage = (message) => {
  if (typeof window !== 'undefined' && typeof window.alert === 'function') {
    window.alert(message);
  }
};

export function createProjectMeasurementActions({
  API,
  C,
  newMeasurementDoc,
  project,
  refreshData,
  setMeasurementDraftLoadingId,
  setNewMeasurementDoc,
  setShowMeasurementForm,
  user,
}) {
  const statusMeta = (st) => st === 'Принято'
    ? [C.success, C.successLight, C.successBorder]
    : st === 'На проверке'
      ? [C.warning, C.warningLight, C.warningBorder]
      : st === 'Отклонено'
        ? [C.danger, C.dangerLight, C.dangerBorder]
        : [C.textSec, C.bgGray, C.border];

  const saveMeasurement = async () => {
    if (!newMeasurementDoc.title.trim() && !newMeasurementDoc.fileUrl && !newMeasurementDoc.photoUrl) {
      alertMessage('Укажите название или загрузите файл/фото');
      return;
    }
    if (!await checkedWrite(API + '/project-measurements', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        ...newMeasurementDoc,
        projectName: project.name,
        ...(Number(project.id) > 0 ? {projectId: Number(project.id)} : {}),
        roomsCreated: Number(newMeasurementDoc.roomsCreated || 0),
        uploadedBy: user.name,
      }),
    })) return false;
    setNewMeasurementDoc(createMeasurementDocForm());
    setShowMeasurementForm(false);
    await refreshData();
  };

  const updateMeasurement = async (doc, patch) => {
    if (!await checkedWrite(API + '/project-measurements/' + doc.id, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(patch),
    })) return false;
    await refreshData('project-measurements', {afterWrite:true});
  };

  const deleteMeasurement = async (doc) => {
    if (!(await confirmAction('Удалить исходник «' + (doc.title || doc.docType || 'обмер') + '»?'))) return;
    if (!await checkedWrite(API + '/project-measurements/' + doc.id, {method: 'DELETE'})) return false;
    await refreshData();
  };

  const generateRoomDrafts = async (doc) => {
    setMeasurementDraftLoadingId(doc.id);
    try {
      const r = await fetch(API + '/project-measurements/' + doc.id + '/ai-draft-rooms', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({replaceExisting: true}),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.detail) alertMessage('Не удалось разобрать источник: ' + (data.detail || 'ошибка'));
      else if (data.source === 'fallback') {
        alertMessage(data.created
          ? 'Обмер разобран без ИИ. Создано черновиков: ' + data.created + '. Сверьте помещения, площади и высоты с оригиналом.'
          : 'ИИ не вернул полный разбор. В тексте нет однозначных площадей. Старые черновики сохранены.');
      } else if (!data.created) alertMessage('ИИ не нашёл помещений. Добавьте текст в комментарий или загрузите более читаемый скан.');
    } catch {
      alertMessage('Не удалось получить результат разбора. Обновите список черновиков перед повтором.');
    } finally {
      setMeasurementDraftLoadingId(null);
      await refreshData();
    }
  };

  const acceptRoomDraft = async (draft) => {
    if (!await checkedWrite(API + '/measurement-room-drafts/' + draft.id + '/accept', {method: 'POST'})) return false;
    await refreshData();
  };

  const rejectRoomDraft = async (draft) => {
    if (!await checkedWrite(API + '/measurement-room-drafts/' + draft.id, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({status: 'Отклонено'}),
    })) return false;
    await refreshData();
  };

  return {
    acceptRoomDraft,
    deleteMeasurement,
    generateRoomDrafts,
    rejectRoomDraft,
    saveMeasurement,
    statusMeta,
    updateMeasurement,
  };
}
