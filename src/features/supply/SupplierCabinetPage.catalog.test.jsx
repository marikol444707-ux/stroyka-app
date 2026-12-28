import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as XLSX from 'xlsx';
import SupplierCabinetPage from './SupplierCabinetPage';

it('does not add a rejected imported row to the displayed catalog', async () => {
  const originalFetch = global.fetch;
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['Наименование', 'Ед.', 'Цена', 'Мин. партия', 'Поставка', 'Примечание'],
    ['Цемент', 'шт', 100, 1, 3, ''],
  ]), 'Каталог');
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
  global.fetch = jest.fn(async (url, options) => {
    if (!options?.method) return { ok: true, json: async () => [] };
    return { ok: false, status: 403, json: async () => ({ detail: 'Нет доступа к каталогу' }) };
  });
  const alert = jest.spyOn(window, 'alert').mockImplementation(() => {});
  const setSupplierCatalog = jest.fn();
  try {
    render(<SupplierCabinetPage API="/api" C={{}} user={{ id: 7, role: 'поставщик', name: 'Поставщик' }}
      supplierTab="catalog" suppliers={[{ id: 1, userId: 7, name: 'Поставщик',canonicalSupplierId:12,relatedSupplierIds:[1,12] },{id:12,userId:7,name:'Поставщик',canonicalSupplierId:12,relatedSupplierIds:[1,12]}]}
      supplierRequisites={{ priceUrl: 'https://example.test/price.xlsx' }}
      supplierCatalog={[]} setSupplierCatalog={setSupplierCatalog} setSupplierRequisites={() => {}} />);
    expect(screen.getByText(/Автозагрузка прайса по ссылке отключена/)).toBeInTheDocument();
    const file = new File([bytes], 'price.xlsx');
    fireEvent.change(screen.getByLabelText('Файл каталога'), { target: { files: [file] } });
    // FileReader and the lazy XLSX parser can exceed RTL's default 1s wait
    // when other test suites are running. Wait for the actionable preview.
    const confirm = await waitFor(() => {
      const button = screen.getByRole('button', { name: /Импортировать 1 позиций/ });
      expect(button).toBeEnabled();
      return button;
    }, { timeout: 5000 });
    fireEvent.click(confirm);
    await screen.findByText(/Подтверждено сохранений: 0.*Нет доступа к каталогу/, {}, { timeout: 5000 });
    const writes = global.fetch.mock.calls.filter(([, options]) => options?.method === 'POST');
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0][1].body).supplierId).toBe(12);
    expect(setSupplierCatalog).not.toHaveBeenCalled();
  } finally { global.fetch = originalFetch; alert.mockRestore(); }
}, 15000);
