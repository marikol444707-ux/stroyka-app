import React, { useState } from 'react';
import SupplierReturnBatch from './SupplierReturnBatch';
import SupplierGoodsReturn, { MainWarehouseReturn } from '../supplier-payments/SupplierGoodsReturn';

const RETURN_ROLES = ['директор', 'зам_директора', 'кладовщик', 'снабженец'];

export default function WarehouseSupplierReturns({
  API = '',
  user,
  companyContext,
  invoices = [],
  suppliers = [],
  supplyDeliveries = [],
  inp = {},
  btnG = {},
  btnB = {},
  card = {},
  C = {},
  refreshData,
}) {
  const [open, setOpen] = useState(false);
  const role = companyContext?.selectedCompany?.role;
  const companyId = Number(companyContext?.selectedCompanyId);
  const member = companyContext?.selectedCompany;
  if (companyContext?.mode !== 'company' || companyContext.loading || companyContext.error ||
      companyContext.readOnly || user?.supportDataSession || member?.readOnly ||
      member?.active === false || member?.companyActive === false ||
      (member?.companyId != null && Number(member.companyId) !== companyId) ||
      !RETURN_ROLES.includes(role) || !Number.isSafeInteger(companyId) || companyId < 1) return null;
  const mainReceipts = (invoices || []).filter(invoice => (
    Number(invoice.companyId) === companyId
    && (!invoice.status || invoice.status === 'Принята')
    && (invoice.mainReturnLines?.length || invoice.stockReturnLines?.length)
    && (invoice.location === 'Основной склад' || invoice.warehouseTarget === 'main')
  ));
  const mainInvoices = mainReceipts.filter(invoice => invoice.mainReturnLines?.length);
  const deliveries = (supplyDeliveries || []).filter(delivery => (
    delivery.goodsReturnAvailable
    && delivery.status === 'Принято'
    && delivery.qualityStatus === 'Принято'
    && Number(delivery.companyId) === companyId
  ));
  return (
    <section aria-label="Возврат поставщику" style={{ ...card, padding: '14px', marginBottom: '14px' }}>
      <button type="button" onClick={() => setOpen(value => !value)} style={{...btnG,width:'fit-content',maxWidth:'100%',height:'auto',whiteSpace:'normal',overflowWrap:'anywhere',flexShrink:0}}>
        {open ? 'Скрыть возврат поставщику' : 'Возврат поставщику'}
      </button>
      {open && (
        <div key={[companyId,user?.id,role].join(':')}>
          <SupplierReturnBatch invoices={mainReceipts}
            {...{API, companyId, deliveries, suppliers, inp, btnB, refreshData}} />
          {!mainReceipts.length && !deliveries.length && (
            <p role="status" style={{ color: C.textSec, fontSize: '13px' }}>
              Нет строк основного склада или принятых поставок, которые можно вернуть поставщику.
            </p>
          )}
          {mainInvoices.map(invoice => (
            <div key={'main-' + invoice.id}>
              <p style={{ margin: '10px 0 0', fontSize: '13px' }}>{'Основной склад · накладная № ' + (invoice.number || invoice.id)}</p>
              <MainWarehouseReturn
                API={API}
                invoice={invoice}
                inp={inp}
                btn={btnG}
                submit={btnB}
                refresh={refreshData}
              />
            </div>
          ))}
          {deliveries.map(delivery => (
            <div key={'delivery-' + delivery.id}>
              <p style={{ margin: '10px 0 0', fontSize: '13px' }}>
                {(delivery.materialName || 'Материал') + ' · ' + (delivery.project || 'объект')}
              </p>
              <SupplierGoodsReturn
                API={API}
                companyId={companyId}
                deliveryId={delivery.id}
                inp={inp}
                btn={btnG}
                submit={btnB}
                refresh={refreshData}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
