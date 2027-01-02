const positiveId = value => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

export const customerPaymentBody = ({ project, projectName, amount, note, date, addedBy, moneyAccount }) => {
  const body = {
    projectName: String(projectName ?? project?.name ?? ''),
    amount,
    note: note || '',
    date,
    addedBy: addedBy || '',
  };
  const projectId = positiveId(project?.id);
  if (projectId) body.projectId = projectId;
  body.moneyAccount = moneyAccount === 'cash' ? 'cash' : 'bank';
  return body;
};

export const confirmedCustomerPayment = (result, companyId, actId) =>
  result?.ok === true && Number.isSafeInteger(result.id) && result.id > 0 &&
  (!companyId || result.companyId === companyId) && result.customerActDocumentId === actId;
