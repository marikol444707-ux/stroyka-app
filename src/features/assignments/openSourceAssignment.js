export function sourceAssignmentPayload({
  projectName,
  title,
  description = '',
  assignedRole = '',
  assignedTo = '',
  dueDate = '',
  sourceType,
  sourceId,
  findingId,
  prescriptionId,
  documentId,
}) {
  return {
    projectName,
    title,
    description,
    assignedRole,
    assignedTo,
    dueDate,
    findingId,
    prescriptionId,
    documentId,
    sourceType,
    sourceId: sourceId == null ? '' : String(sourceId),
    actionLabel: 'Открыть поручение',
    actionPayload: JSON.stringify({
      type: 'source_assignment',
      source: sourceType,
      sourceType,
      sourceId: sourceId == null ? '' : String(sourceId),
      findingId,
      prescriptionId,
      documentId,
      projectName,
    }),
    dedupeKey: sourceType && sourceId != null ? `SOURCE:${sourceType}:${sourceId}` : '',
  };
}

export async function openOrCreateSourceAssignment({
  createAiTask,
  navigateTo,
  setAssignmentLink,
  user,
  companyId,
  payload,
  stayOnPage = false,
  onOpened,
}) {
  if (typeof createAiTask !== 'function') return null;
  const task = await createAiTask(payload);
  if (!task?.id) return null;
  const findingLinked = Boolean(task.systemGenerated || task.findingId || payload?.findingId);
  if (typeof onOpened === 'function') onOpened(task);
  if (stayOnPage || findingLinked) return task;
  if (typeof setAssignmentLink === 'function' && user?.id && companyId) {
    setAssignmentLink({id: task.id, companyId, userId: user.id});
  }
  if (typeof navigateTo === 'function') {
    navigateTo('assignments', {
      type: 'assignment',
      taskId: task.id,
      companyId,
      recipientUserId: user?.id,
    });
  }
  return task;
}
