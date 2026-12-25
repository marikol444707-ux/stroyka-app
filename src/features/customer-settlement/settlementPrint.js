import { formatRub } from '../../utils/formatMoney';

const line = (label, value) => `<tr><td>${label}</td><td>${formatRub(value)}</td></tr>`;

export function customerSettlementPrint(settlement) {
  if (!settlement) return '<p>Окончательный расчёт недоступен.</p>';
  const contracts = (settlement.contracts || []).map(contract => {
    const statements = (contract.statements || []).map(row =>
      `<tr><td>КС-3 № ${row.number || row.documentId}</td><td>${formatRub(row.amount)}</td>`
      + `<td>${formatRub(row.paidAmount)}</td><td>${formatRub(row.advanceCredited)}</td>`
      + `<td>${row.confirmed ? formatRub(row.remainingDebt) : 'нужна сверка'}</td></tr>`).join('');
    return `<h3>Договор ${contract.number ? '№ ' + contract.number : '#' + contract.contractId}</h3>`
      + '<table>'
      + line('Сумма договора', contract.contractAmount)
      + line('Принято по КС-3', contract.acceptedAmount)
      + line('Оплачено заказчиком', contract.paidAmount)
      + line('Зачёт аванса', contract.advanceCredited)
      + line('Гарантийное удержание', contract.retentionAmount)
      + line('Остаток долга заказчика', contract.remainingDebt)
      + '</table>'
      + (statements ? '<table><tr><th>Справка</th><th>Сумма</th><th>Оплачено</th><th>Зачёт</th><th>Остаток</th></tr>'
        + statements + '</table>' : '');
  }).join('');
  return '<section><h2>Окончательный расчёт по договору</h2>'
    + `<p>Объект — ${settlement.projectName || ''}</p>`
    + '<table>'
    + line('Сумма договора', settlement.contractAmount)
    + line('Принято по актам КС-3', settlement.acceptedAmount)
    + line('Оплачено заказчиком по КС-3', settlement.paidAmount)
    + line('Зачёт аванса', settlement.advanceCredited)
    + line('Удержания', settlement.retentionAmount)
    + line('Поступило денег от заказчика', settlement.cashReceived)
    + line('Поступления без привязки к КС-3', settlement.unlinkedAmount)
    + line('Остаток долга заказчика', settlement.remainingDebt)
    + '</table>'
    + contracts
    + (settlement.reconciled ? '<p>Итог сверен с первичными актами и платежами.</p>'
      : '<p>Нужна сверка: ' + (settlement.issues || []).join('; ') + '</p>')
    + '</section>';
}
