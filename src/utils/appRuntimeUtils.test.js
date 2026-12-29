import QRCode from 'qrcode';
import {daysInMonth, daysInMonthFor, doPrint, generateQR, loadStoredUser, payrollMonthNow, timesheetMapFromRows} from './appRuntimeUtils';

test('timesheet days are bound to the selected year and month', () => {
  expect(daysInMonthFor('2026-12')[0]).toBe('2026-12-01');
  expect(daysInMonthFor('2026-12')).toHaveLength(31);
  expect(daysInMonthFor('2027-01')[0]).toBe('2027-01-01');
  expect(daysInMonthFor('2026-02')).toHaveLength(28);
  expect(daysInMonthFor('2024-02')).toHaveLength(29);
  expect(daysInMonth).toEqual(daysInMonthFor(payrollMonthNow()));
  expect(timesheetMapFromRows([
    {staffId: 5, day: '2026-12-01'},
    {staffId: 5, day: '1'},
  ])).toEqual({'5-2026-12-01': true});
});

test('builds a QR image in the browser without a foreign service', () => {
  const image = generateQR('otpauth://totp/Stroyka:person@example.test?secret=LOCALONLY', 180);
  expect(image.startsWith('data:image/svg+xml')).toBe(true);
  expect(image).not.toContain('qrserver');
  expect(decodeURIComponent(image)).toContain('<svg');
  const qr = QRCode.create('otpauth://totp/Stroyka:person@example.test?secret=LOCALONLY', { errorCorrectionLevel: 'M' });
  let dark = null;
  for (let row = 0; row < qr.modules.size && !dark; row += 1) {
    for (let column = 0; column < qr.modules.size; column += 1) {
      if (qr.modules.get(row, column)) {
        dark = { row, column };
        break;
      }
    }
  }
  expect(decodeURIComponent(image)).toContain(`<rect x="${dark.column}" y="${dark.row}"`);
});

describe('loadStoredUser cookie session boundary', () => {
  afterEach(() => localStorage.clear());

  test('loads the public user without requiring a browser bearer token', () => {
    localStorage.setItem('user', JSON.stringify({id: 7, role: 'директор', email: 'director@example.test'}));

    expect(loadStoredUser()).toEqual(expect.objectContaining({id: 7, role: 'директор'}));
  });

  test('removes a legacy browser bearer token while preserving a valid public user', () => {
    localStorage.setItem('authToken', 'legacy-token');
    localStorage.setItem('user', JSON.stringify({id: 7, role: 'директор', email: 'director@example.test'}));

    expect(loadStoredUser()).toEqual(expect.objectContaining({id: 7, role: 'директор'}));
    expect(localStorage.getItem('authToken')).toBeNull();
  });
});

describe('doPrint HTML boundary', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    document.querySelectorAll('iframe').forEach(frame => frame.remove());
  });

  test('removes executable markup before writing the print document', () => {
    doPrint('<p>Документ</p><img src="x" onerror="window.__xss=1"><script>window.__xss=2</script>');

    const frame = document.querySelector('iframe');
    expect(frame).not.toBeNull();
    expect(frame.contentDocument.body).toHaveTextContent('Документ');
    expect(frame.contentDocument.querySelector('script')).toBeNull();
    expect(frame.contentDocument.querySelector('img')).not.toHaveAttribute('onerror');
  });

  test.each([true, false])('keeps keyboard focus in an open preview during print (open=%s)', open => {
    const dialog = document.createElement('dialog');
    dialog.open = open;
    document.body.appendChild(dialog);
    try {
      doPrint('<p>Проверка печати</p>');
      const frame = document.querySelector('iframe');
      frame.contentWindow.focus = jest.fn();
      frame.contentWindow.print = jest.fn();
      jest.advanceTimersByTime(300);
      expect(frame.contentWindow.focus).toHaveBeenCalledTimes(open ? 0 : 1);
      expect(frame.contentWindow.print).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(2000);
      expect(frame.isConnected).toBe(false);
    } finally {
      dialog.remove();
    }
  });

  test('applies landscape only to marked wide previews', () => {
    doPrint('<section data-print-layout="torg12-landscape">Накладная</section>');
    let frame=document.querySelector('iframe');
    expect(frame.contentDocument.head).toHaveTextContent('@page{size:A4 landscape');
    frame.remove();
    doPrint('<section data-print-layout="upd-landscape">УПД</section>');
    frame=document.querySelector('iframe');
    expect(frame.contentDocument.head).toHaveTextContent('@page{size:A4 landscape');
    expect(frame.contentDocument.head).toHaveTextContent('.upd-table');
    frame.remove();
    doPrint('<section data-print-layout="local-estimate-landscape">ЛСР</section>');
    frame=document.querySelector('iframe');
    expect(frame.contentDocument.head).toHaveTextContent('@page{size:A4 landscape');
    expect(frame.contentDocument.head).toHaveTextContent('.local-estimate-table');
    frame.remove();
    doPrint('<section>Счёт</section>');
    frame=document.querySelector('iframe');
    expect(frame.contentDocument.head).not.toHaveTextContent('@page');
  });

});
