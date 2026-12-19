import React, { useState } from 'react';
import SupplierGoodsReturn, { MainWarehouseReturn } from '../supplier-payments/SupplierGoodsReturn';

const RETURN_ROLES = ['директор', 'зам_директора', 'кладовщик', 'снабженец'];

export default function WarehouseSupplierReturns({
  API = '',
  user,
  companyContext,
  invoices = [],
  supplyDeliveries = [],
  inp = {},
  btnG = {},
  btnB = {},
  card = {},
  C = {},
  refreshData,
}) {
  const [open, setOpen] = useState(false);
  const role = companyContext?.selectedCompany?.role || user?.role || '';
  const companyId = Number(companyContext?.selectedCompanyId || user?.companyId || user?.company_id);
  if (!RETURN_ROLES.includes(role) || !(companyId > 0)) return null;
  const mainInvoices = (invoices || []).filter(invoice => (
    Number(invoice.companyId) === companyId
    && Array.isArray(invoice.mainReturnLines)
    && invoice.mainReturnLines.length > 0
    && (invoice.location === 'Основной склад' || invoice.warehouseTarget === 'main')
  ));
  const deliveries = (supplyDeliveries || []).filter(delivery => (
    delivery.goodsReturnAvailable
    && delivery.status === 'Принято'
    && delivery.qualityStatus === 'Принято'
    && Number(delivery.companyId) === companyId
  ));
  return (
    <section aria-label="Возврат поставщику" style={{ ...card, padding: '14px', marginBottom: '14px' }}>
      <button type="button" onClick={() => setOpen(value => !value)} style={btnG}>
        {open ? 'Скрыть возврат поставщику' : 'Возврат поставщику'}
      </button>
      {open && (
        <div>
          {!mainInvoices.length && !deliveries.length && (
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
