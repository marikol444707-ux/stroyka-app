export const SUPPLIER_CONTRACT_CHECK_PLACE = 'Бухгалтерия → Документы поставщиков → Договоры поставщиков';
export const CONTRACT_REVIEW_ROLES = ['директор', 'зам_директора', 'снабженец', 'бухгалтер'];

let openContractCheck = null;

export function registerContractCheckOpener(opener) {
  openContractCheck = opener;
  return () => {
    if (openContractCheck === opener) openContractCheck = null;
  };
}

export function openSupplierContractCheck() {
  if (typeof openContractCheck === 'function') openContractCheck();
}
