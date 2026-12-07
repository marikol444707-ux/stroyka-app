const positiveId = value => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

export const customerPaymentBody = ({ project, projectName, amount, note, date, addedBy }) => {
  const body = {
    projectName: String(projectName ?? project?.name ?? ''),
    amount,
    note: note || '',
    date,
    addedBy: addedBy || '',
  };
  const projectId = positiveId(project?.id);
  if (projectId) body.projectId = projectId;
  return body;
};
