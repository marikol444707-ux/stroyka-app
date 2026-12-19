import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import WarehouseSupplierReturns from './WarehouseSupplierReturns';

const invoice = (id, companyId = 2) => ({
  id, companyId, number: 'Н-' + id, location: 'Основной склад', warehouseTarget: 'main',
  mainReturnLines: [{ index: 0, name: 'Кабель', unit: 'м', pending: 0 }],
});
const delivery = {
  id: 7, companyId: 2, materialName: 'Гипс', project: 'QA · Штукатурка',
  goodsReturnAvailable: true, status: 'Принято', qualityStatus: 'Принято',
};

test.each(['кладовщик', 'снабженец', 'зам_директора', 'директор'])('%s sees supplier returns for every invoice', role => {
  render(
    <WarehouseSupplierReturns
      API=""
      user={{ role, companyId: 2 }}
      companyContext={{ mode: 'company', selectedCompanyId: 2, selectedCompany: { role } }}
      invoices={[invoice(5), invoice(8), invoice(9, 3)]}
      supplyDeliveries={[delivery, { ...delivery, id: 8, companyId: 4 }]}
      btnG={{}}
      btnB={{}}
      card={{}}
      C={{ textSec: '#666' }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Возврат поставщику' }));
  expect(screen.getByText(/накладная № Н-5/)).toBeInTheDocument();
  expect(screen.getByText(/накладная № Н-8/)).toBeInTheDocument();
  expect(screen.queryByText(/Н-9/)).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Возврат поставщику' }).length).toBeGreaterThan(1);
  expect(screen.getByText(/Гипс/)).toBeInTheDocument();
});

test.each(['прораб', 'главный_инженер', 'бухгалтер'])('%s does not get the warehouse supplier return control', role => {
  render(
    <WarehouseSupplierReturns
      user={{ role }}
      companyContext={{ mode: 'company', selectedCompanyId: 2, selectedCompany: { role } }}
      invoices={[invoice(5)]}
      supplyDeliveries={[delivery]}
    />,
  );
  expect(screen.queryByRole('button', { name: 'Возврат поставщику' })).toBeNull();
});
