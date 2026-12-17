// These cabinets have their own loaders and are outside the construction workforce.
const standaloneRoles = new Set(['system_owner', 'platform_admin', 'platform_support', 'billing_admin', 'account_owner', 'account_admin']);
export const usesStandaloneCabinet = user => standaloneRoles.has(user?.role);
