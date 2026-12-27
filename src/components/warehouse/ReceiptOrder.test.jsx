import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { WarehouseInvoiceCard } from './WarehouseInvoicesParts';
import { buildReceiptOrder, canPrintReceiptOrder } from '../../utils/print/receiptOrder';
import { sanitizeDocumentHtml } from '../../utils/safeHtml';

const context = {mode:'company', selectedCompanyId:2, selectedCompany:{id:2,role:'директор',fullName:'Новое название'}};
const line = {invoiceLineIndex:0, name:'Кабель <ВВГ>', unit:'м', quantity:10, price:12.15, lineTotal:121.5};
const invoice = {id:5,companyId:2,number:'А<1>',date:'2026-12-27',project:'Школа',status:'Принята',
  supplierName:'Поставщик',acceptedBy:'Иванов',vat:'Без НДС',totalBase:121.5,totalVat:0,totalWithVat:121.5,
  items:[line],documentParties:{buyer:{fullName:'ООО <Тест>',okpo:'00123456'},supplier:{fullName:'Архивный поставщик'}}};
const print = changes => sanitizeDocumentHtml(buildReceiptOrder({...invoice,...changes}, context));
const cells = html => within(new DOMParser().parseFromString(html, 'text/html').body).getAllByRole('row', {hidden:true}).slice(1).map(
  row => within(row).getAllByRole('cell', {hidden:true}).map(cell => cell.textContent));

test('М-4 выводит закреплённые реквизиты и сверенные суммы без подстановки текущего профиля', () => {
  const html = print();
  expect(html).toContain('0315003');
  expect(html).toContain('ООО &lt;Тест&gt;');
  expect(html).toContain('Архивный поставщик');
  expect(html).toContain('00123456');
  expect(html).toContain('А&lt;1&gt; от 27.12.2026');
  expect(html).not.toMatch(/Новое название|undefined|NaN/);
  expect(cells(html)[0]).toEqual(['Кабель <ВВГ>','','','м','10','10','12,15','121,50','0,00','121,50','','']);
  expect(print({documentParties:null})).toContain('Поставщик');
  expect(print({documentParties:null})).not.toContain('Новое название');
});

test('сумма нормализованной строки имеет приоритет, старый total применяется только без lineTotal', () => {
  const row = changes => cells(print({items:[{...line, ...changes}]}))[0].slice(7,10);
  expect(row({total:99})).toEqual(['121,50','0,00','121,50']);
  expect(row({lineTotal:undefined,total:121.5})).toEqual(['121,50','0,00','121,50']);
  expect(row({lineTotal:0,total:121.5})).toEqual(['','','']);
  expect(row({lineTotal:121.49,total:121.5})).toEqual(['','','']);
});

test('недостача и брак уже вычтены складом, количество по документу в упаковках, суммы не переносятся', () => {
  const html = print({items:[{...line,documentQuantity:7,documentUnit:'уп.',conversionStatus:'confirmed',
    packageContentQuantity:2,shortage:1,defective:1},{...line,invoiceLineIndex:1,quantity:0,documentQuantity:3,shortage:3}]});
  expect(cells(html)[0].slice(3,10)).toEqual(['м','7 уп.','10','','','','']);
  expect(cells(html)[1].slice(4,6)).toEqual(['3','0']);
  expect(html).toContain('Суммы требуют сверки');
  expect(html).not.toContain('121,50');
});

test('НДС выводится из сохранённых итогов без распределения налога по строкам', () => {
  const html = print({vat:'НДС 22%',totalBase:100,totalVat:22,totalWithVat:122,items:[{...line,lineTotal:122}]});
  expect(cells(html)[0].slice(6,10)).toEqual(['','','','122,00']);
  expect(cells(html)[1].slice(1,4)).toEqual(['100,00','22,00','122,00']);
  expect(print({totalVat:9})).not.toContain('121,50');
});

test('не печатает чужие, отменённые, частичные или неподтверждённые источники', () => {
  for (const changes of [{companyId:3},{status:'Аннулирована'},{receiptAccepted:false},{accountingRequired:false},
    {documentParties:{reviewRequired:true}}, {items:[]}, {items:[line,line]}, {items:[{...line,invoiceLineIndex:1}]},
    {items:[{...line,quantity:null}]},{items:[{...line,quantity:0}]},{items:[{...line,companyId:3}]},
    {items:[{...line,conversionStatus:'needs_review'}]}]) {
    expect(() => buildReceiptOrder({...invoice,...changes},context)).toThrow();
  }
  for (const selectedCompany of [{id:3,role:'директор'},{role:'кладовщик'},{role:'прораб'},null]) {
    expect(canPrintReceiptOrder(invoice,{...context,selectedCompany})).toBe(false);
  }
  expect(canPrintReceiptOrder(invoice,{...context,mode:'all'})).toBe(false);
});

test.each([true,false])('повторная печать из карточки без изменения склада, мобильный экран %s', isMobile => {
  const showPreview = jest.fn(), refreshData = jest.fn();
  const card = reconstructed => <WarehouseInvoiceCard inv={invoice} invoiceRows={{items:invoice.items,reconstructed}}
    companyContext={context} estimateControl={[]} estimateIssues={[]} isSupplyDeliveryInvoice={() => false}
    renderControlBadge={() => null} projectName="Школа" materialTransfers={[]} C={{}} card={{}} isMobile={isMobile}
    showPreview={showPreview} refreshData={refreshData} />;
  const {rerender} = render(card(true));
  expect(screen.queryByLabelText('Приходный ордер М-4')).toBeNull();
  rerender(card(false));
  const button = screen.getByLabelText('Приходный ордер М-4');
  fireEvent.click(button);
  fireEvent.click(button);
  expect(showPreview).toHaveBeenCalledTimes(2);
  expect(showPreview.mock.calls[0][0]).toContain('0315003');
  expect(showPreview.mock.calls[0]).toEqual(showPreview.mock.calls[1]);
  expect(refreshData).not.toHaveBeenCalled();
});
