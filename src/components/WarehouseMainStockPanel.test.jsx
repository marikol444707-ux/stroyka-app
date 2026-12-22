import { fireEvent, render, screen } from '@testing-library/react';
import WarehouseMainStockPanel from './WarehouseMainStockPanel';

test('a zero minimum does not print an extra zero after the material name', () => {
  render(
    <WarehouseMainStockPanel
      user={{ role: 'кладовщик' }}
      warehouseMain={[{ id: 1, name: 'QA цемент тест', unit: 'шт', quantity: 10, price: 0, minQuantity: 0, category: '' }]}
      listSearch=""
      setListSearch={() => {}}
      matchSearch={() => true}
      openReceiveInvoice={() => {}}
      exportToExcel={() => {}}
      deleteMainMaterial={() => {}}
      C={{ text: '#111', textSec: '#444', textMuted: '#888', danger: '#b00', dangerLight: '#fee', dangerBorder: '#fcc', border: '#ddd', bgWhite: '#fff', success: '#080' }}
      inp={{}}
      btnO={{}}
      btnG={{}}
      btnR={{}}
      tbl={{}}
      tblH={{}}
      tblC={{}}
      badge={() => ({})}
      isMobile={false}
    />,
  );
  expect(screen.getByText('QA цемент тест').textContent).toBe('QA цемент тест');
  expect(screen.queryByText('0')).not.toBeInTheDocument();
});

function stock(role, isMobile, price, selectedRole) {
  const exportToExcel = jest.fn();
  const material = { id: 2, name: 'Кабель', quantity: 4, unit: 'м' };
  if (price !== undefined) material.price = price;
  render(
    <WarehouseMainStockPanel
      user={{ role }}
      companyContext={{ selectedCompany: { role: selectedRole } }}
      warehouseMain={[material]}
      matchSearch={() => true}
      listSearch=""
      setListSearch={() => {}}
      C={{}}
      isMobile={isMobile}
      exportToExcel={exportToExcel}
    />,
  );
  expect(screen.getByText('4 м')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Excel' }));
  return exportToExcel.mock.calls[0][0][0];
}

test.each([false, true])('foreman stock without a price never becomes zero rubles (mobile %s)', mobile => {
  const row = stock('прораб', mobile);
  expect(screen.queryByText(/₽|^Цена$|^Сумма$/)).toBeNull();
  expect(row).toEqual({ Наименование: 'Кабель', Количество: 4, Единица: 'м' });
});

test.each(['прораб', 'кладовщик', 'главный_инженер'])('%s cannot export cached purchase prices', role => {
  const row = stock(role, false, 42.75);
  expect(row).not.toHaveProperty('Цена');
  expect(row).not.toHaveProperty('Сумма');
  expect(screen.queryByText(/₽/)).toBeNull();
});

test.each([false, true])('director sees the same price and total as in Excel (mobile %s)', mobile => {
  const row = stock('директор', mobile, 42.75);
  expect(screen.getByText('42,75 ₽')).toBeInTheDocument();
  expect(screen.getByText('171,00 ₽')).toBeInTheDocument();
  expect(row).toMatchObject({ Цена: 42.75, Сумма: 171 });
});

test('switching to a foreman membership hides the account director prices', () => {
  const row = stock('директор', true, 42.75, 'прораб');
  expect(row).not.toHaveProperty('Цена');
  expect(screen.queryByText(/₽/)).toBeNull();
});
