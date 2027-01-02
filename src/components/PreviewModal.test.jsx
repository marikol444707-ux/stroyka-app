import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import PreviewModal from './PreviewModal';
import { notifyQualityJournalMutation } from '../utils/qualityJournalEvents';
import usePreviewInvalidation from '../hooks/usePreviewInvalidation';
import { buildPerformerContractHtml } from '../utils/contractTemplates';

afterEach(() => localStorage.clear());

test('customer KS calculation table keeps padded columns and a horizontal scroll region', () => {
  const content = '<h2>Расчёт для КС-2</h2><div class="customer-ks-scroll" role="region" aria-label="Таблица расчёта КС-2 — горизонтальная прокрутка" tabindex="0"><table class="customer-ks-table"><thead><tr><th style="padding:8px 10px">Работа</th><th style="padding:8px 10px">Сумма, ₽</th></tr></thead><tbody><tr><td style="padding:8px 10px">Штукатурка стен</td><td style="padding:8px 10px">1 250,00</td></tr></tbody></table></div>';
  render(<PreviewModal content={content} title="Расчёт КС-2" onPrint={jest.fn()} onClose={jest.fn()} />);
  expect(screen.getByRole('region', { name: 'Таблица расчёта КС-2 — горизонтальная прокрутка' })).toHaveAttribute('tabindex', '0');
  expect(screen.getByRole('cell', { name: 'Штукатурка стен' })).toHaveStyle({ padding: '8px 10px' });
  expect(screen.getByRole('columnheader', { name: 'Сумма, ₽' })).toHaveStyle({ padding: '8px 10px' });
});

test('contract work table has its own accessible scroll area and retains full print data', () => {
  const content = buildPerformerContractHtml({
    contract: { id: 23, project: 'Школа' },
    items: [{ name: 'Монтаж кабеля в защитных трубах', quantity: 2000, unit: 'м', priceBrigade: 29 }],
  });
  const print = jest.fn();
  const close = jest.fn();
  render(<PreviewModal content={content} title="Договор" onPrint={print} onClose={close} />);
  const region = screen.getByRole('region', { name: 'Перечень работ договора' });
  expect(region).toHaveAttribute('tabindex', '0');
  expect(screen.getByRole('cell', { name: 'Монтаж кабеля в защитных трубах' })).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: /^58\s000,00$/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Распечатать' }));
  expect(print).toHaveBeenCalledWith(expect.stringContaining('Монтаж кабеля в защитных трубах'));
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  expect(close).toHaveBeenCalledTimes(1);
});

test.each(['mutation', 'scope', 'storage'])('cached HTML cannot be printed after %s changes', change => {
  localStorage.setItem('user', JSON.stringify({ id: 1 }));
  localStorage.setItem('stroyka.companyContext.v1.1', JSON.stringify({ mode: 'company', companyId: 2 }));
  const print = jest.fn();
  const close = jest.fn();
  render(<PreviewModal content="<p>Old private HTML</p>" title="Journal" onPrint={print} onClose={close} />);
  if (change === 'mutation') act(() => notifyQualityJournalMutation());
  else {
    localStorage.setItem('stroyka.companyContext.v1.1', JSON.stringify({ mode: 'company', companyId: 3 }));
    if (change === 'storage') act(() => window.dispatchEvent(new Event('storage')));
  }
  fireEvent.click(screen.getByRole('button', { name: /Распечатать/ }));
  expect(print).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalled();
  expect(screen.queryByText('Old private HTML')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Распечатать/ })).toBeDisabled();
});

test('failed load invalidates already rendered HTML even if parent close does not unmount immediately', () => {
  const print = jest.fn();
  const clear = jest.fn();
  function Harness({ status }) {
    usePreviewInvalidation({ user: { id: 1 }, companyContext: {}, qualityJournalLoadState: { cables: { status } }, setPreviewContent: clear });
    return <PreviewModal content="<p>Old private HTML</p>" title="Journal" onPrint={print} onClose={clear} />;
  }
  const { rerender } = render(<Harness status="ready" />);
  rerender(<Harness status="error" />);
  fireEvent.click(screen.getByRole('button', { name: /Распечатать/ }));
  expect(print).not.toHaveBeenCalled();
  expect(screen.queryByText('Old private HTML')).not.toBeInTheDocument();
});

describe('PreviewModal HTML boundary', () => {
  test('removes executable markup before previewing or printing', () => {
    const onPrint = jest.fn();
    const {container} = render(
      <PreviewModal
        content={'<p>Безопасный текст</p><img src="x" onerror="window.__xss=1"><script>window.__xss=2</script>'}
        title="Смета"
        onClose={jest.fn()}
        onPrint={onPrint}
      />,
    );

    expect(screen.getByText('Безопасный текст')).toBeInTheDocument();
    // Script nodes have no accessible role; inspect the HTML security boundary.
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByRole('img')).not.toHaveAttribute('onerror');

    fireEvent.click(screen.getByRole('button', {name:/распечатать/i}));
    expect(onPrint).toHaveBeenCalledTimes(1);
    expect(onPrint.mock.calls[0][0]).not.toMatch(/<script|onerror/i);
  });
});

test.each(['torg12','upd'])('wide %s document has a keyboard-focusable independent scrolling area; print stays intact', layout=>{
  const print=jest.fn();
  const content='<section data-print-layout="'+layout+'-landscape"><table class="'+layout+'-table"><tbody><tr><td>Последняя графа</td></tr></tbody></table></section>';
  render(<PreviewModal content={content} title="Документ" onPrint={print}/>);
  const region=screen.getByRole('region',{name:/горизонтальная прокрутка/});
  expect(region).toHaveAttribute('tabindex','0');
  expect(region).toContainElement(screen.getByText('Последняя графа'));
  fireEvent.click(screen.getByRole('button',{name:'Распечатать'}));
  expect(print).toHaveBeenCalledWith(expect.stringContaining('Последняя графа'));
  expect(print).toHaveBeenCalledWith(expect.stringContaining('data-print-layout'));
});

test.each(['Escape', 'button'])('preview takes focus and returns it to the opener on %s', how => {
  function Documents() {
    const [open, setOpen] = React.useState(false);
    return <>
      <button onClick={() => setOpen(true)}>Открыть М-8</button>
      {open && <PreviewModal title="М-8" content="<p>Карта</p>" onClose={() => setOpen(false)} />}
    </>;
  }
  render(<Documents />);
  const opener = screen.getByRole('button', { name: 'Открыть М-8' });
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole('dialog', { name: 'М-8' });
  const close = screen.getByRole('button', { name: 'Закрыть' });
  expect(close).toHaveFocus();
  expect(dialog).toContainElement(close);
  if (how === 'Escape') fireEvent.keyDown(close, { key: 'Escape' });
  else fireEvent.click(close);
  expect(dialog).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
});
