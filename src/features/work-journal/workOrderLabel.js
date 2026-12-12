export function workOrderLabel(contractItem) {
  const number = Number(contractItem?.contractId ?? contractItem?.contract_id);
  return Number.isSafeInteger(number) && number > 0 ? `Наряд №${number}` : '';
}
