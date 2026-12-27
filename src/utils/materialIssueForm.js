// The role only suggests an operation when filling out a new transfer.
export const proposedIssueForm = transfer => transfer.issueForm ||
  (String(transfer.toPersonRole || '').trim().toLowerCase() === 'субподрядчик' ? 'M15' : 'M11');

// Previously issued documents stay M-15 even if the recipient is an employee.
export const isInternalIssue = transfer => transfer.issuePartySnapshot?.documentKind === 'materialIssueM11';
