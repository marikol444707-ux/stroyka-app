import React from 'react';
import { fireEvent, render, screen, within, waitFor, act } from '@testing-library/react';
import { WarehouseInvoiceCard } from './WarehouseInvoicesParts';
import ReceiptOrderAction from './ReceiptOrderAction';
import { buildReceiptOrder, canPrintReceiptOrder, receiptOrderAvailability } from '../../utils/print/receiptOrder';
import { sanitizeDocumentHtml } from '../../utils/safeHtml';

const context = {mode:'company', selectedCompanyId:2, selectedCompany:{companyId:2,company_id:2,role:'директор',fullName:'Новое название'}};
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

test('дополняет шапку старой накладной только закреплённым снимком этой накладной', () => {
  const legacy = {...invoice, documentParties: null};
  const snapshot = {companyId:2, invoiceId:5, name:'ООО Подтверждённое', inn:'1234567890', okpo:'00123456'};
  const html = buildReceiptOrder(legacy, context, snapshot);
  expect(html).toContain('Организация — ООО Подтверждённое');
  expect(html).toContain('ОКПО 00123456');
  expect(html).toContain('закреплены для этого прихода');
  expect(buildReceiptOrder(legacy, context)).toContain('реквизиты М-4 не закреплены');
  for (const changes of [{companyId:3}, {invoiceId:6}, {inn:'не ИНН'}]) {
    expect(() => buildReceiptOrder(legacy, context, {...snapshot,...changes})).toThrow();
  }
  expect(() => buildReceiptOrder(legacy, context, {companyId:2, fullName:'Текущий профиль', inn:'1234567890', okpo:'00123456'})).toThrow();
});

test('сохраняет историческое название и дополняет ОКПО при совпадении ИНН', () => {
  const historical = {...invoice, documentParties:{buyer:{fullName:'ООО Архив', inn:'1234567890'}}};
  const snapshot = {companyId:2, invoiceId:5, name:'ООО Архив', inn:'1234567890', okpo:'00123456'};
  const html = buildReceiptOrder(historical, context, snapshot);
  expect(html).toContain('Организация — ООО Архив');
  expect(html).toContain('ОКПО 00123456');
  expect(html).not.toContain('ООО Новое');
  expect(() => buildReceiptOrder(historical, context, {...snapshot, inn:'0987654321'})).toThrow();
  expect(() => buildReceiptOrder(historical, context, {...snapshot, name:'ООО Новое'})).toThrow();
});

const legacy = {...invoice, documentParties:null};
const proposed = {companyId:2, invoiceId:5, name:'ООО Подтверждённое', inn:'1234567890', okpo:'00123456'};
const originalFetch = global.fetch;
afterEach(()=>{global.fetch=originalFetch;});

test('без доступного профиля неполная форма не блокируется',async()=>{
  global.fetch = jest.fn(async()=>({ok:true,json:async()=>({snapshot:null,proposal:null})}));
  const showPreview=jest.fn();
  render(<ReceiptOrderAction invoice={legacy} companyContext={context} showPreview={showPreview}/>);
  fireEvent.click(screen.getByRole('button',{name:'Приходный ордер М-4'}));
  await waitFor(()=>expect(showPreview).toHaveBeenCalledTimes(1));
  expect(showPreview.mock.calls[0][0]).toContain('реквизиты М-4 не закреплены');
  expect(showPreview.mock.calls[0][0]).not.toContain('Новое название');
});

test('подтверждение закрепляет просмотренные поля, повторная печать использует сохранённый снимок',async()=>{
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ok:true,json:async()=>({snapshot:null,proposal:proposed})})
    .mockResolvedValueOnce({ok:true,json:async()=>({snapshot:proposed,proposal:null})})
    .mockResolvedValueOnce({ok:true,json:async()=>({snapshot:proposed,proposal:{...proposed,name:'Новое название'}})});
  const showPreview=jest.fn();
  render(<ReceiptOrderAction invoice={legacy} companyContext={context} showPreview={showPreview}/>);
  fireEvent.click(screen.getByRole('button',{name:'Проверить реквизиты М-4'}));
  const confirm = await screen.findByRole('button',{name:'Закрепить и открыть М-4'});
  expect(screen.getByText(/Организация: ООО Подтверждённое/)).toBeVisible();
  expect(showPreview).not.toHaveBeenCalled();
  expect(global.fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(confirm);
  await waitFor(()=>expect(showPreview).toHaveBeenCalledTimes(1));
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({confirm:true,expected:proposed});
  expect(global.fetch.mock.calls[1][1].headers['X-Company-Id']).toBe('2');
  fireEvent.click(screen.getByRole('button',{name:'Приходный ордер М-4'}));
  await waitFor(()=>expect(showPreview).toHaveBeenCalledTimes(2));
  expect(showPreview.mock.calls[0]).toEqual(showPreview.mock.calls[1]);
  expect(showPreview.mock.calls[1][0]).toContain('ОКПО 00123456');
});

test('запоздавшее подтверждение после смены компании не открывает чужой документ',async()=>{
  let resolveSave;
  const save = new Promise(resolve=>{resolveSave=resolve;});
  global.fetch = jest.fn().mockResolvedValueOnce({ok:true,json:async()=>({snapshot:null,proposal:proposed})})
    .mockReturnValueOnce(save);
  const showPreview=jest.fn();
  const {rerender}=render(<ReceiptOrderAction invoice={legacy} companyContext={context} showPreview={showPreview}/>);
  fireEvent.click(screen.getByRole('button',{name:'Проверить реквизиты М-4'}));
  fireEvent.click(await screen.findByRole('button',{name:'Закрепить и открыть М-4'}));
  rerender(<ReceiptOrderAction invoice={{...legacy,companyId:3}} companyContext={{...context,selectedCompanyId:3,selectedCompany:{companyId:3,role:'директор'}}} showPreview={showPreview}/>);
  await act(async()=>resolveSave({ok:true,json:async()=>({snapshot:proposed})}));
  expect(showPreview).not.toHaveBeenCalled();
  expect(screen.queryByRole('button',{name:'Закрепить и открыть М-4'})).not.toBeInTheDocument();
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
  expect(screen.getByLabelText('Приходный ордер М-4')).toBeDisabled();
  expect(screen.getByText('Нет сохранённых строк исходной накладной.')).toBeVisible();
  fireEvent.click(screen.getByLabelText('Приходный ордер М-4'));
  expect(showPreview).not.toHaveBeenCalled();
  rerender(card(false));
  const button = screen.getByLabelText('Приходный ордер М-4');
  fireEvent.click(button);
  fireEvent.click(button);
  expect(showPreview).toHaveBeenCalledTimes(2);
  expect(showPreview.mock.calls[0][0]).toContain('0315003');
  expect(showPreview.mock.calls[0]).toEqual(showPreview.mock.calls[1]);
  expect(refreshData).not.toHaveBeenCalled();
});

test('scope uses the actual company membership and never exposes blocked reasons for another tenant or non-finance role', () => {
  expect(canPrintReceiptOrder(invoice,context)).toBe(true);
  for (const company of [{companyId:3,role:'директор'}, {companyId:2,company_id:3,role:'директор'},
    {companyId:2,role:'прораб'}, {companyId:2,role:'директор',active:false},
    {companyId:2,role:'бухгалтер',companyActive:false}, {role:'бухгалтер'}]) {
    expect(receiptOrderAvailability(invoice,{...context,selectedCompany:company})).toEqual({visible:false, reason:''});
  }
  for (const changes of [{loading:true},{error:'Не удалось загрузить компании'},{mode:'all_companies'}]) {
    expect(receiptOrderAvailability(invoice,{...context,...changes}).visible).toBe(false);
  }
  expect(receiptOrderAvailability({...invoice,company_id:3},context).visible).toBe(false);
});

test.each([
  [{status:'Аннулирована'}, 'Нет подтверждённого прихода на склад.'],
  [{receiptAccepted:false}, 'Нет подтверждённого прихода на склад.'],
  [{accountingRequired:false}, 'Нет бухгалтерского основания для этого прихода.'],
  [{documentParties:{reviewRequired:true}}, 'Требуется сверка сторон исходного документа.'],
  [{items:[]}, 'Нет сохранённых строк исходной накладной.'],
  [{items:[{...line,invoiceLineIndex:1}]}, 'Исходные строки неполные или не совпадают с накладной.'],
  [{items:[{...line,conversionStatus:'needs_review'}]}, 'Требуется сверка материала, количества или упаковок.'],
  [{items:[{...line,quantity:0}]}, 'Нет принятого количества.'],
])('blocked authorized receipt explains why without enabling print (%j)', (changes, reason) => {
  expect(receiptOrderAvailability({...invoice,...changes},context)).toEqual({visible:true,reason});
  expect(canPrintReceiptOrder({...invoice,...changes},context)).toBe(false);
});
