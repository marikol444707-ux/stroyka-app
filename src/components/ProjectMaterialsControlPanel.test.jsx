import { fireEvent, render, screen } from '@testing-library/react';
import ProjectMaterialsControlPanel from './ProjectMaterialsControlPanel';

const colors = {
  text: '#111827', textSec: '#475569', textMuted: '#64748b', bg: '#f8fafc', bgWhite: '#fff',
  border: '#cbd5e1', accent: '#ea580c', accentBorder: '#fb923c', accentLight: '#ffedd5',
  success: '#047857', successBorder: '#6ee7b7', successLight: '#ecfdf5',
  info: '#0369a1', infoBorder: '#7dd3fc', infoLight: '#f0f9ff',
  warning: '#a16207', warningBorder: '#facc15', warningLight: '#fefce8', danger: '#b91c1c'
};

const styles = {
  card: {}, tbl: {}, tblH: {}, tblC: {}, btnB: {},
  badge: () => ({})
};

const rows = Array.from({ length: 161 }, (_, index) => ({
  key: `material-${index + 1}`,
  name: `Материал ${index + 1}`,
  unit: 'шт',
  sections: [], workRefs: [], aliases: [], planDetails: [], invalidPlanDetails: [], normDetails: [],
  invoiceDetails: [], supplyDetails: [], movementDetails: [], holders: []
}));

function renderPanel(overrides = {}) {
  const project = {companyId: 7, id: 11, name: 'Тестовый объект'};
  return render(
    <ProjectMaterialsControlPanel
      project={project}
      projectName="Тестовый объект"
      rows={rows}
      C={colors}
      {...styles}
      fmtMeasure={(value, unit) => `${value || 0} ${unit || ''}`.trim()}
      materialControlStatus={() => ({ label: 'Готово', color: colors.success, bg: colors.successLight, border: colors.successBorder })}
      renderMaterialSupplyAction={() => null}
      renderMaterialAliasControls={() => null}
      showPreview={() => {}}
      buildMaterialRequirementContent={() => ''}
      {...overrides}
    />
  );
}

describe('ProjectMaterialsControlPanel pagination', () => {
  test('adds a bounded next page instead of rendering every material at once', () => {
    renderPanel();

    expect(screen.getByText('Показано 80 из 161. Заявку можно создать прямо в колонке «Статус».')).toBeInTheDocument();
    expect(screen.queryByText('Материал 81')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё 80 материалов' }));

    expect(screen.getByText('Показано 160 из 161. Заявку можно создать прямо в колонке «Статус».')).toBeInTheDocument();
    expect(screen.getByText('Материал 160')).toBeInTheDocument();
    expect(screen.queryByText('Материал 161')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё 1 материал' }));
    expect(screen.getByText('Материал 161')).toBeInTheDocument();
    expect(screen.queryByText(/^Показать ещё/)).not.toBeInTheDocument();
  });

  test('passes the stored project owner to material actions', () => {
    const renderMaterialSupplyAction = jest.fn(() => null);

    renderPanel({renderMaterialSupplyAction});

    expect(renderMaterialSupplyAction).toHaveBeenCalledWith(
      {companyId: 7, id: 11, name: 'Тестовый объект'},
      expect.objectContaining({key: 'material-1'}),
    );
  });
});

test('mobile labels use the remaining count and expand each list independently', () => {
  const norms = rows.slice(0, 10).map((row, i) => ({
    ...row, name: 'Норма ' + (i + 1), works: i === 0 ? [{ name: 'Монтаж' }] : [], normSources: [],
  }));
  renderPanel({
    isMobile: true, rows: rows.slice(0, 48), normRows: norms.slice(0, 9),
    normCtrl: { overRows: norms, withoutNormRows: [] },
  });
  expect(screen.getByText('1 расчёт')).toBeInTheDocument();
  expect(screen.queryByText('Материал 48')).toBeNull();
  fireEvent.click(screen.getByText('Показать ещё 3 материала'));
  expect(screen.getByText('Материал 48')).toBeInTheDocument();
  expect(screen.queryByText('Норма 9')).toBeNull();
  fireEvent.click(screen.getByText('Показать ещё 1 строку норм'));
  expect(screen.getByText('Норма 9')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Показать ещё 2 отклонения'));
  expect(screen.getByText('Норма 10')).toBeInTheDocument();
  expect(screen.queryByText(/^Показать ещё/)).toBeNull();
});

test('search, material status and work package expose their actual selection', () => {
  const items = [
    { ...rows[0], planQty: 1, planDetails: [{ packageName: 'Монтаж' }] },
    rows[1],
  ];
  renderPanel({ rows: items, buildRowsForPackage: () => items.slice(0, 1) });
  const button = (name, pressed) => screen.getByRole('button', { name, pressed });
  const search = screen.getByRole('textbox', { name: 'Поиск материала, раздела или работы' });
  fireEvent.change(search, { target: { value: 'Материал 2' } });
  expect(screen.queryByText('Материал 1')).toBeNull();
  fireEvent.change(search, { target: { value: '' } });
  fireEvent.click(button('Смета: 1', false));
  expect(button('Смета: 1', true)).toBeInTheDocument();
  expect(screen.queryByText('Материал 2')).toBeNull();
  fireEvent.click(button('Все: 2', false));
  fireEvent.click(button('Монтаж', false));
  expect(button('Монтаж', true)).toBeInTheDocument();
  expect(screen.queryByText('Материал 2')).toBeNull();
  fireEvent.click(button('Весь объект', false));
  expect(screen.getByText('Материал 2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '1 строка сметы', expanded: false }));
  expect(screen.getByRole('button', { name: '1 строка сметы', expanded: true })).toBeInTheDocument();
});

test.each([true, false])('источники показывают день документа без сдвига, мобильный вид %s', isMobile => {
  const item = { qty: 2, unit: 'м' };
  renderPanel({ isMobile, rows: [{
    ...rows[0],
    invoiceDetails: [{ ...item, number: 'А-2026-01-10', date: '2026-12-29' }],
    supplyDetails: [{ ...item, supplierName: 'База' }, { ...item, number: '2', date: '30.12.2026' }],
    movementDetails: [{ ...item, to: 'Цех', date: '2026-12-28T23:50:00-05:00' }],
  }] });
  expect(screen.getByText('Накладные: №А-2026-01-10 · 2 м · 29.12.2026')).toBeVisible();
  expect(screen.getByText('Поставки: База · 2 м; №2 · 2 м · 30.12.2026')).toBeVisible();
  expect(screen.getByText('Перемещения: Цех · 2 м · 28.12.2026')).toBeVisible();
});
