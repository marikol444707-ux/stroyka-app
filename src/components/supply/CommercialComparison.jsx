import React from 'react';
import { formatRub } from '../../utils/formatMoney';

const money = value => formatRub(Number(value));
const cell = { padding: 8, minWidth: 130, textAlign: 'left', verticalAlign: 'top' };
const header = { ...cell, minWidth: 90 };

function minimum(rows, key) {
  const values = rows.map(row => row[key]).filter(value => typeof value === 'number' && Number.isFinite(value));
  return values.length > 1 ? Math.min(...values) : null;
}

function MarkedValue({ children, marked, label, colors }) {
  return <div style={marked ? { color: colors.success, background: colors.successLight, padding: 4, borderRadius: 4 } : undefined}>
    {children}
    {marked && <strong style={{ display: 'block', fontSize: 11 }}>{label}</strong>}
  </div>;
}

export default function CommercialComparison({
  C, compareResult: result, hasSelectedOffer = false, onShowOffer, selectableOfferIds = [], onChooseOffer,
}) {
  if (!result) return null;
  const ranking = result.ranking || [];
  const best = ranking.find(row => row.offerId === result.bestOfferId) || ranking[0];
  const cheapest = minimum(ranking, 'totalPrice');
  const fastest = minimum(ranking, 'deliveryDays');
  const canChoose = !hasSelectedOffer && typeof onChooseOffer === 'function' && selectableOfferIds.length > 0;
  const rows = [
    { label: 'Сумма КП', show: offer => (
      <MarkedValue marked={cheapest !== null && offer.totalPrice === cheapest} label="Лучшая цена" colors={C}>
        {money(offer.totalPrice)}{offer.vatIncluded ? ' · с НДС' : ' · без НДС'}
      </MarkedValue>
    ) },
    { label: 'Доставка', show: offer => (
      <MarkedValue marked={fastest !== null && offer.deliveryDays === fastest} label="Самый короткий срок" colors={C}>
        {offer.deliveryDays} дн.
      </MarkedValue>
    ) },
    { label: 'Оплата', show: offer => offer.paymentTerms || 'Не указано' },
    { label: 'Балл', show: offer => offer.score ?? '—' },
    { label: 'Рейтинг', show: offer => offer.reliability ? <>
      <strong>{offer.rating}/5</strong>
      <small style={{ display: 'block' }}>В срок: {offer.reliability.onTimeCount} из {offer.reliability.sampleSize}</small>
      <small style={{ display: 'block' }}>Приёмок с претензиями: {offer.reliability.withClaimsCount}</small>
    </> : (offer.rating > 0 ? offer.rating + '/5' : '—') },
  ];
  return <section aria-label="Сравнение предложений" style={{ padding: 16, background: C.bg, border: '1px solid '+C.border, borderRadius: 14, marginBottom: 12 }}>
    {result.error ? <p role="alert">{result.error}</p> : <>
      <div style={{ padding: 16, background: C.successLight, border: '1px solid '+C.successBorder, borderRadius: 12 }}>
        <span style={{ color: C.success, fontSize: 12, fontWeight: 700 }}>ЛУЧШЕЕ ПРЕДЛОЖЕНИЕ ПО УСЛОВИЯМ</span>
        <h3 style={{ margin: '8px 0', color: C.text }}>{result.bestSupplier}</h3>
        {best && <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 24px' }}>
          <strong style={{ fontSize: 22 }}>{money(best.totalPrice)}</strong>
          <span>{best.vatIncluded ? 'С НДС' : 'Без НДС'} · доставка {best.deliveryDays} дн.</span>
          <span>{best.paymentTerms || 'Условия оплаты не указаны'}</span>
        </div>}
        <p style={{ marginBottom: 0, fontSize: 13 }}>{hasSelectedOffer ? 'Результат сравнения показан для справки.' : 'Откройте предложение, проверьте количество, сумму и условия оплаты. Подтвердите заказ в карточке поставщика.'}</p>
        {!hasSelectedOffer && onShowOffer && <button type="button" onClick={() => onShowOffer(result.bestOfferId)} style={{ marginTop: 12, padding: '10px 14px', background: C.success, color: '#fff', border: 0, borderRadius: 8, cursor: 'pointer', fontWeight: 600 }}>Открыть предложение</button>}
      </div>
      <p style={{ fontSize: 13 }}>{result.aiText ? 'Почему этот вариант: '+result.aiText : 'Сравнение готово. Пояснение ИИ сейчас недоступно.'}</p>
      {ranking.length === 1 && <p style={{ fontSize: 13 }}>Из полученных предложений только это покрывает всю заявку.</p>}
      {ranking.length > 0 && <>
        <div tabIndex={0} role="region" aria-label="Условия по поставщикам" style={{ maxWidth: '100%', overflowX: 'auto' }}>
          <table aria-label="Условия КП по поставщикам" style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr><th scope="col" style={header}>Условия</th>
                {ranking.map(offer => <th scope="col" key={offer.offerId} style={{ ...cell, overflowWrap: 'anywhere' }}>{offer.supplier}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => <tr key={row.label}>
                <th scope="row" style={header}>{row.label}</th>
                {ranking.map(offer => <td style={cell} key={offer.offerId}>{row.show(offer)}</td>)}
              </tr>)}
              {canChoose && <tr>
                <th scope="row" style={header}>Выбор КП</th>
                {ranking.map(offer => <td style={cell} key={offer.offerId}>
                  {selectableOfferIds.includes(offer.offerId) && (
                    <button type="button" aria-label={'Выбрать КП: ' + offer.supplier} onClick={() => onChooseOffer(offer.offerId)}>
                      Выбрать
                    </button>
                  )}
                </td>)}
              </tr>}
            </tbody>
          </table>
        </div>
        <p style={{ fontSize: 12, color: C.textSec }}>Сравниваем всю заявку: сумма — 40%, доставка, оплата и рейтинг — по 20%. Дополнительные расходы учитываются, если поставщик включил их в сумму. Оригинал КП проверьте перед выбором.</p>
      </>}
      <p style={{ fontSize: 12, color: C.textSec }}>{hasSelectedOffer ? 'Поставщик уже выбран. Сравнение не меняет ваш выбор.' : 'Это рекомендация. Поставщик пока не выбран.'}</p>
    </>}
    {result.excludedOffers?.length > 0 && <div style={{ marginTop: 12 }}><strong>Не участвуют в сравнении</strong><ul>{result.excludedOffers.map(row => <li key={row.offerId}>{row.supplier}: {row.reason}</li>)}</ul></div>}
  </section>;
}
