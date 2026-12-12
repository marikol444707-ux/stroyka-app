import { render, screen } from '@testing-library/react';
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
