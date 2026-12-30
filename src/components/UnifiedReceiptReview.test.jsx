import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import UnifiedReceiptReview from './UnifiedReceiptReview';
import ScanInvoiceModal from './ScanInvoiceModal';
import { normalizeInvoiceImageFiles } from '../utils/invoiceImages';
jest.mock('../utils/invoiceImages', () => ({ invoiceImageAccept: 'image/*', normalizeInvoiceImageFiles: jest.fn() }));
const response = data => ({ok:true,json:async()=>data});
const scan = {parsed:{documentType:'waybill',number:'12',date:'2026-10-18',supplierInn:'123',buyerInn:'456',items:[{name:'Цемент',unit:'т',quantity:10}]},originalUrls:['/original'],location:'Объект'};
const match = {status:'match',matchedBatch:{waybillNumber:'12',lines:[{id:1,materialName:'Цемент',unit:'т',shippedQuantity:10}]}};
beforeEach(() => {global.fetch=jest.fn();normalizeInvoiceImageFiles.mockResolvedValue([{base64:'data',mimeType:'image/jpeg',originalName:'a.jpg'}]);});
afterEach(() => jest.restoreAllMocks());
test('delivery acceptance is prefilled by quantity and does not require a scan', async () => {
  const done = jest.fn();
  fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, invoiceId: 3 }) });
  render(<UnifiedReceiptReview API="/api" scan={{
    delivery: { id: 15, materialName: 'Кабель', unit: 'м', shippedQuantity: 4 },
    parsed: { documentType: 'waybill', items: [{ name: 'Кабель', unit: 'м', quantity: 4 }] },
    originalUrls: [],
  }} onConfirmed={done} />);
  expect(await screen.findByLabelText('Количество Кабель')).toHaveValue(4);
  fireEvent.change(screen.getByLabelText('Качество Кабель'), { target: { value: 'Брак' } });
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить приёмку' }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(fetch.mock.calls[0][0]).toBe('/api/supply-deliveries/15/receive');
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(expect.objectContaining({
    quantityAcceptance: true, physicalReceiptConfirmed: true, receivedQuantity: 4, qualityStatus: 'Брак',
  }));
  expect(fetch.mock.calls.some(call => String(call[0]).includes('warehouse-receipts'))).toBe(false);
});
test('an HTML resolve failure stays in Russian and keeps the prefilled confirm', async () => {
  fetch.mockResolvedValue({
    ok: false,
    headers: { get: () => 'text/html' },
    json: async () => { throw new SyntaxError("Unexpected token '<'"); },
  });
  render(<UnifiedReceiptReview API="/api" scan={{
    ...scan,
    delivery: { id: 15, materialName: 'Цемент', unit: 'т', shippedQuantity: 10 },
  }} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Сервер не принял запрос, обратитесь в поддержку');
  expect(screen.getByLabelText('Количество Цемент')).toHaveValue(10);
  expect(screen.getByRole('button', { name: 'Подтвердить приёмку' })).toBeEnabled();
  expect(screen.queryByText(/Unexpected token/)).not.toBeInTheDocument();
});
test('actual quantity starts blank, requires confirmation and prevents duplicate posting', async()=>{
  fetch.mockResolvedValueOnce(response(match)).mockResolvedValueOnce(response({ok:true,warehouseInvoiceIds:[42]}));
  render(<UnifiedReceiptReview API="/api" scan={scan}/>);
  const qty = await screen.findByLabelText('Фактически принято: Цемент');
  const button = screen.getByText('Подтвердить фактическую приёмку');
  expect(qty).toHaveValue(null); expect(button).toBeDisabled();
  fireEvent.change(qty,{target:{value:'8'}});expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(button);fireEvent.click(button);
  await screen.findByText(/Приёмка подтверждена/);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetch.mock.calls[1][1].body).actualLines[0].receivedQuantity).toBe(8);
});
test('finalized shortage is read only and opens existing receipt through provided callback',async()=>{
  const open=jest.fn();fetch.mockResolvedValue(response({...match,matchedBatch:{...match.matchedBatch,lines:[{...match.matchedBatch.lines[0],receivedQuantity:7,receivedAt:'now',warehouseInvoiceId:9}]}}));
  render(<UnifiedReceiptReview API="/api" scan={scan} onOpenReceipt={open}/>);
  await screen.findByText(/Недостача: 3/);expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  expect(screen.queryByText('Подтвердить фактическую приёмку')).not.toBeInTheDocument();fireEvent.click(screen.getByText('Открыть приход'));expect(open).toHaveBeenCalledWith(9);
});
test.each(['review','ambiguous'])('%s cannot create a separate document',async(status)=>{
  fetch.mockResolvedValue(response({status}));render(<UnifiedReceiptReview API="/api" scan={scan}/>);
  await screen.findByRole('alert');expect(screen.queryByText('Оформить отдельный документ')).not.toBeInTheDocument();
});
test('only no_match explicitly continues standalone with original and confirmation',async()=>{
  const next=jest.fn();fetch.mockResolvedValue(response({status:'no_match'}));render(<UnifiedReceiptReview API="/api" scan={scan} onNewDocument={next}/>);
  fireEvent.click(await screen.findByText('Оформить отдельный документ'));expect(next).toHaveBeenCalledWith(expect.objectContaining({newDocumentConfirmed:true,physicalReceiptConfirmed:false,originalUrls:['/original']}));
});
function Scanner({onDraft, ...props}) {
  const [draft,setDraft]=React.useState({location:'Объект',supplier:'',items:[]});
  const [busy,setBusy]=React.useState(false);
  return <><button onClick={()=>setDraft(prev=>({...prev,supplier:'Ручное имя'}))}>Править поставщика</button><ScanInvoiceModal showScanInvoice setShowScanInvoice={()=>{}} setShowScannedInvoiceForm={()=>{}} C={{}} API="/api" projects={[{id:11,name:"Объект",companyId:7}]} companyId={7} newInvoice={draft} setNewInvoice={value=>setDraft(prev=>{const next=typeof value==='function'?value(prev):value;onDraft?.(next);return next;})} scanningInvoice={busy} setScanningInvoice={setBusy} unifiedReceipt {...props}/></>;
}
const pick = container => fireEvent.change(screen.getByLabelText('Оригиналы документа'), {target:{files:[new File(['x'],'a.jpg',{type:'image/jpeg'})]}});
test('scan uploads original before OCR and opens review without posting',async()=>{
  fetch.mockResolvedValueOnce(response({url:'/original'})).mockResolvedValueOnce(response({ok:true,data:scan.parsed})).mockResolvedValueOnce(response(match));
  const {container}=render(<Scanner/>);pick(container);await screen.findByLabelText('Фактически принято: Цемент');
  expect(fetch.mock.calls.map(call=>call[0])).toEqual(['/api/upload-photo','/api/scan-invoice','/api/warehouse-receipts/resolve']);
});
test('OCR failure retains uploaded original and blocks posting',async()=>{
  const draft=jest.fn();fetch.mockResolvedValueOnce(response({url:'/original'})).mockResolvedValueOnce(response({ok:false,error:'Не распознано'})).mockResolvedValueOnce(response({status:'review'}));
  const {container}=render(<Scanner onDraft={draft}/>);pick(container);await screen.findByText(/Перенесите реквизиты/);
  await screen.findByText(/Приёмка заблокирована, оригиналы сохранены/);
  expect(draft).toHaveBeenLastCalledWith(expect.objectContaining({originalUrls:['/original']}));expect(fetch).toHaveBeenCalledTimes(3);
});
test('upload failure blocks OCR and resolver',async()=>{
  fetch.mockResolvedValue({ok:false,json:async()=>({})});const {container}=render(<Scanner/>);pick(container);await screen.findByRole('alert');expect(fetch).toHaveBeenCalledTimes(1);
});
test('late OCR preserves manual edit',async()=>{
  let finish;const draft=jest.fn();fetch.mockResolvedValueOnce(response({url:'/original'})).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce(response(match));
  const {container}=render(<Scanner onDraft={draft}/>);pick(container);await waitFor(()=>expect(finish).toBeDefined());fireEvent.click(screen.getByText('Править поставщика'));
  finish(response({ok:true,data:{...scan.parsed,supplier:'OCR supplier'}}));await screen.findByLabelText('Фактически принято: Цемент');expect(draft).toHaveBeenLastCalledWith(expect.objectContaining({supplier:'Ручное имя'}));
});
test('cancel ignores late OCR',async()=>{
  let finish;const callback=jest.fn();fetch.mockResolvedValueOnce(response({url:'/original'})).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const {container}=render(<Scanner onDocumentScanned={callback}/>);pick(container);await waitFor(()=>expect(finish).toBeDefined());fireEvent.click(screen.getByText('Отмена'));finish(response({ok:true,data:scan.parsed}));
  await waitFor(()=>expect(screen.queryByText('Проверка документа и фактической поставки')).not.toBeInTheDocument());expect(callback).not.toHaveBeenCalled();
});
test('manual document changes require fresh resolver and survive unrelated render',async()=>{
  fetch.mockResolvedValueOnce(response(match)).mockResolvedValueOnce(response({status:'no_match'}));
  const next=jest.fn();const view=render(<UnifiedReceiptReview API="/api" scan={scan} onNewDocument={next}/>);
  await screen.findByLabelText('Фактически принято: Цемент');
  fireEvent.change(screen.getByLabelText('Номер документа'),{target:{value:'MANUAL-2'}});
  view.rerender(<UnifiedReceiptReview API="/api" scan={scan} onNewDocument={next}/>);
  expect(screen.getByLabelText('Номер документа')).toHaveValue('MANUAL-2');
  fireEvent.click(screen.getByText('Повторить проверку'));
  fireEvent.click(await screen.findByText('Оформить отдельный документ'));
  expect(JSON.parse(fetch.mock.calls[1][1].body).document.waybillNumber).toBe('MANUAL-2');
  expect(next).toHaveBeenCalledWith(expect.objectContaining({receiptDocument:expect.objectContaining({waybillNumber:'MANUAL-2'})}));
});
test('partial batch displays closed shortage and asks actual only for unreceived line',async()=>{
  fetch.mockResolvedValue(response({...match,receiptState:'partial',matchedBatch:{...match.matchedBatch,lines:[{...match.matchedBatch.lines[0],receivedQuantity:7,status:'Проблема'}, {id:2,materialName:'Песок',unit:'т',shippedQuantity:5}]}}));
  render(<UnifiedReceiptReview API="/api" scan={scan}/>);
  await screen.findByText(/Недостача: 3/);
  expect(screen.queryByLabelText('Фактически принято: Цемент')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Фактически принято: Песок')).toHaveValue(null);
  expect(screen.getByText(/Ожидает приёмки: 5/)).toBeInTheDocument();
});
test('outdated resolver cannot replace new document review',async()=>{
  let finish;fetch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce(response({status:'no_match'}));
  const view=render(<UnifiedReceiptReview API="/api" scan={scan}/>);
  view.rerender(<UnifiedReceiptReview API="/api" scan={{...scan,parsed:{...scan.parsed,number:'new'}}}/>);
  await screen.findByText('Оформить отдельный документ');finish(response(match));
  await waitFor(()=>expect(screen.queryByLabelText('Фактически принято: Цемент')).not.toBeInTheDocument());
});
test('project original upload carries exact authorized projectId and company filter',async()=>{
  fetch.mockResolvedValueOnce(response({url:'/original'})).mockResolvedValueOnce(response({ok:true,data:scan.parsed})).mockResolvedValueOnce(response(match));
  const {container}=render(<Scanner companyId={7} projects={[{id:22,name:'Объект',companyId:8},{id:11,name:'Объект',companyId:7}]}/>);
  pick(container);await screen.findByLabelText('Фактически принято: Цемент');
  const body=fetch.mock.calls[0][1].body;
  expect(body.get('projectId')).toBe('11');expect(body.get('projectName')).toBe('Объект');
});
test.each([
  [], [{id:11,name:'Объект',companyId:8}], [{name:'Объект'}], [{id:0,name:'Объект'}],
  [{id:11,name:'Объект',companyId:7},{id:12,name:'Объект',companyId:7}],
].map(projects => [projects]))('missing, invalid or ambiguous authorized project blocks upload (%j)',async(projects)=>{
  const {container}=render(<Scanner companyId={7} projects={projects}/>);pick(container);
  expect(await screen.findByText(/Не удалось однозначно определить объект/)).toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();
});
test('main warehouse original does not carry projectId',async()=>{
  fetch.mockResolvedValueOnce(response({url:'/original'})).mockResolvedValueOnce(response({ok:true,data:scan.parsed})).mockResolvedValueOnce(response(match));
  const {container}=render(<Scanner/>);
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'Основной склад'}});pick(container);
  await screen.findByLabelText('Фактически принято: Цемент');
  expect(fetch.mock.calls[0][1].body.get('projectId')).toBeNull();
});
test('company scope change discards late uploaded result before recognition',async()=>{
  let finish;const callback=jest.fn();fetch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(<Scanner companyId={7} onDocumentScanned={callback}/>);pick(view.container);
  await waitFor(()=>expect(finish).toBeDefined());view.rerender(<Scanner companyId={8} onDocumentScanned={callback}/>);
  finish(response({url:'/old-company-original'}));await waitFor(()=>expect(callback).not.toHaveBeenCalled());
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('existing receipt can reset to upload a different document without posting', async()=>{
  const draft=jest.fn();
  fetch.mockResolvedValueOnce(response({url:'/original'})).mockResolvedValueOnce(response({ok:true,data:scan.parsed})).mockResolvedValueOnce(response({status:'existing_receipt',receipts:[{id:91,number:'12',date:'2026-10-18',lines:[]}]}));
  const {container}=render(<Scanner onDraft={draft}/>);pick(container);
  await screen.findByText(/Документ уже оприходован/);
  fireEvent.click(screen.getByText('Другой документ (сбросить черновик)'));
  expect(await screen.findByLabelText('Оригиналы документа')).toBeInTheDocument();
  expect(screen.queryByText(/Документ уже оприходован/)).not.toBeInTheDocument();
  expect(draft).toHaveBeenLastCalledWith(expect.objectContaining({location:'Объект',originalUrls:[],items:[]}));
  expect(fetch).toHaveBeenCalledTimes(3);
});

const candidate = {id:21,companyId:7,sourceSupplierInvoiceId:81,sourceInvoice:{id:81,invoiceNumber:'INV-8',invoiceDate:'2026-10-01'},waybillNumber:'12',waybillDate:'2026-10-18',project:'Объект',documentParties:{supplier:{fullName:'Поставщик',inn:'123'},buyer:{fullName:'Покупатель',inn:'456'}},lines:match.matchedBatch.lines};
const paymentScan = {...scan,companyId:7,parsed:{...scan.parsed,documentType:'payment_invoice',number:'INV-8',date:'2026-10-01'}};
const chooseCandidate = async (label = 'Проверить выбранную отгрузку') => {
  fireEvent.click((await screen.findAllByRole('radio'))[0]);
  fireEvent.click(screen.getByLabelText('Подтверждаю выбранную отгрузку и связь с загруженным документом.'));
  fireEvent.click(screen.getByText(label));
};

test('ambiguous choice requires separate selection confirmation and rechecks before posting',async()=>{
  fetch.mockResolvedValueOnce(response({status:'ambiguous',candidateBatches:[candidate,{...candidate,id:22}]}))
    .mockResolvedValueOnce(response(match)).mockResolvedValueOnce(response({ok:true,warehouseInvoiceIds:[42]}));
  render(<UnifiedReceiptReview API="/api" scan={{...scan,companyId:7}}/>);
  const options=await screen.findAllByRole('radio');
  const button=screen.getByText('Проверить выбранную отгрузку');
  expect(options.every(option=>!option.checked)).toBe(true);expect(button).toBeDisabled();
  expect(screen.queryByText('Подтвердить фактическую приёмку')).not.toBeInTheDocument();
  fireEvent.click(options[0]);expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(options[1]);expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(button);
  fireEvent.change(await screen.findByLabelText('Фактически принято: Цемент'),{target:{value:'9'}});
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual(expect.objectContaining({selectedBatchId:22,explicitSelectionConfirmed:true,sourceSupplierInvoiceId:81,companyId:7}));
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByText('Подтвердить фактическую приёмку'));
  await screen.findByText(/Приёмка подтверждена/);
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual(expect.objectContaining({selectedBatchId:22,explicitSelectionConfirmed:true,sourceSupplierInvoiceId:81,physicalReceiptConfirmed:true}));
});

test('server rejection of chosen batch blocks posting without standalone fallback',async()=>{
  fetch.mockResolvedValueOnce(response({status:'ambiguous',candidateBatches:[candidate]}))
    .mockResolvedValueOnce({ok:false,json:async()=>({detail:'Нет доступа к выбранной отгрузке'})});
  render(<UnifiedReceiptReview API="/api" scan={scan}/>);await chooseCandidate();
  expect(await screen.findByRole('alert')).toHaveTextContent('Нет доступа к выбранной отгрузке');
  expect(screen.queryByText('Подтвердить фактическую приёмку')).not.toBeInTheDocument();
  expect(screen.queryByText('Оформить отдельный документ')).not.toBeInTheDocument();expect(fetch).toHaveBeenCalledTimes(2);
});

test('foreign company candidates are not exposed and cannot be chosen',async()=>{
  fetch.mockResolvedValue(response({status:'ambiguous',candidateBatches:[{...candidate,companyId:8}]}));
  render(<UnifiedReceiptReview API="/api" scan={{...scan,companyId:7}}/>);
  await screen.findByRole('alert');expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  expect(screen.queryByText('Проверить выбранную отгрузку')).not.toBeInTheDocument();
});

test.each(['no_match','match','review','source_selection'])('payment invoice %s cannot post stock or open standalone receipt',async(status)=>{
  fetch.mockResolvedValue(response({...match,status}));
  render(<UnifiedReceiptReview API="/api" scan={paymentScan}/>);
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Тип документа')).toBeDisabled();
  expect(screen.queryByText('Подтвердить фактическую приёмку')).not.toBeInTheDocument();
  expect(screen.queryByText('Оформить отдельный документ')).not.toBeInTheDocument();
  const payload=JSON.parse(fetch.mock.calls[0][1].body);
  expect(payload.document).toEqual(expect.objectContaining({documentType:'payment_invoice',invoiceNumber:'INV-8',invoiceDate:'2026-10-01'}));
  expect(payload.document).not.toHaveProperty('waybillNumber');expect(payload.document).not.toHaveProperty('waybillDate');
});

test('invoice selection requires new waybill upload and keeps only actual waybill originals in resolve and confirm',async()=>{
  const draft=jest.fn();
  fetch.mockResolvedValueOnce(response({url:'/invoice-original'})).mockResolvedValueOnce(response({ok:true,data:paymentScan.parsed}))
    .mockResolvedValueOnce(response({status:'source_selection',requiresWaybill:true,candidateBatches:[candidate]}))
    .mockResolvedValueOnce(response({url:'/waybill-original'})).mockResolvedValueOnce(response({ok:true,data:scan.parsed}))
    .mockResolvedValueOnce(response(match)).mockResolvedValueOnce(response({ok:true,warehouseInvoiceIds:[42]}));
  const view=render(<Scanner onDraft={draft}/>);pick(view.container);
  await chooseCandidate('Загрузить фактическую накладную');
  await screen.findByLabelText('Оригиналы документа');
  expect(screen.getByText(/Выбрана отгрузка #21 по счёту #81/)).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(draft).toHaveBeenLastCalledWith(expect.objectContaining({sourceSupplierInvoiceId:81,selectedBatchId:21,explicitSelectionConfirmed:true,originalUrls:[],sourceInvoiceOriginalUrls:['/invoice-original'],items:[]}));
  expect(draft.mock.calls.at(-1)[0]).not.toHaveProperty('number');
  expect(draft.mock.calls.at(-1)[0]).not.toHaveProperty('date');
  pick(view.container);fireEvent.change(await screen.findByLabelText('Фактически принято: Цемент'),{target:{value:'8'}});
  const resolved=JSON.parse(fetch.mock.calls[5][1].body);
  expect(resolved).toEqual(expect.objectContaining({sourceSupplierInvoiceId:81,selectedBatchId:21,explicitSelectionConfirmed:true,originalUrls:['/waybill-original'],companyId:7,projectId:11}));
  expect(resolved.document).toEqual(expect.objectContaining({documentType:'waybill',waybillNumber:'12',waybillDate:'2026-10-18'}));
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByText('Подтвердить фактическую приёмку'));
  await screen.findByText(/Приёмка подтверждена/);
  expect(JSON.parse(fetch.mock.calls[6][1].body)).toEqual(expect.objectContaining({...resolved,physicalReceiptConfirmed:true}));
});

test('resetting selected invoice clears its original and source context',async()=>{
  const draft=jest.fn();fetch.mockResolvedValueOnce(response({url:'/invoice-original'})).mockResolvedValueOnce(response({ok:true,data:paymentScan.parsed}))
    .mockResolvedValueOnce(response({status:'source_selection',requiresWaybill:true,candidateBatches:[candidate]}));
  const view=render(<Scanner onDraft={draft}/>);pick(view.container);await chooseCandidate('Загрузить фактическую накладную');
  fireEvent.click(await screen.findByText('Другой документ (сбросить черновик)'));
  const reset=draft.mock.calls.at(-1)[0];
  expect(reset).toEqual(expect.objectContaining({originalUrls:[],items:[]}));
  for (const key of ['selectedBatchId','sourceSupplierInvoiceId','sourceInvoiceOriginalUrls','requiresWaybill']) expect(reset).not.toHaveProperty(key);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test('company change clears selected invoice source and originals',async()=>{
  const draft=jest.fn();fetch.mockResolvedValueOnce(response({url:'/invoice-original'})).mockResolvedValueOnce(response({ok:true,data:paymentScan.parsed}))
    .mockResolvedValueOnce(response({status:'source_selection',requiresWaybill:true,candidateBatches:[candidate]}));
  const view=render(<Scanner onDraft={draft} companyId={7}/>);pick(view.container);await chooseCandidate('Загрузить фактическую накладную');
  await screen.findByText(/Выбрана отгрузка #21/);
  view.rerender(<Scanner onDraft={draft} companyId={8}/>);
  await waitFor(()=>expect(screen.queryByText(/Выбрана отгрузка #21/)).not.toBeInTheDocument());
  expect(draft.mock.calls.at(-1)[0]).not.toHaveProperty('sourceSupplierInvoiceId');
});

test('missing OCR identity stays blank instead of assuming waybill number and date',async()=>{
  const draft=jest.fn();fetch.mockResolvedValueOnce(response({url:'/original'})).mockResolvedValueOnce(response({ok:true,data:{...scan.parsed,number:'',date:''}}))
    .mockResolvedValueOnce(response({status:'review'}));
  const view=render(<Scanner onDraft={draft}/>);pick(view.container);await screen.findByRole('alert');
  expect(screen.getByLabelText('Номер документа')).toHaveValue('');expect(screen.getByLabelText('Дата документа')).toHaveValue('');
  expect(draft).toHaveBeenLastCalledWith(expect.objectContaining({number:'',date:''}));
});

test('source-scoped no match cannot escape into standalone receipt',async()=>{
  fetch.mockResolvedValue(response({status:'no_match'}));
  render(<UnifiedReceiptReview API="/api" scan={{...scan,sourceSupplierInvoiceId:81,selectedBatchId:21,explicitSelectionConfirmed:true}}/>);
  await screen.findByRole('alert');expect(screen.queryByText('Оформить отдельный документ')).not.toBeInTheDocument();
});

test('company-wide scan displays actual shipment destination before confirmation',async()=>{
  fetch.mockResolvedValue(response({...match,matchedBatch:{...match.matchedBatch,project:'Школа'}}));
  render(<UnifiedReceiptReview API="/api" scan={{...scan,location:'Основной склад'}}/>);
  expect(await screen.findByText('Место приёмки: Школа')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Приход будет оформлен на склад этого объекта');
  expect(screen.queryByText('Место приёмки: Основной склад')).not.toBeInTheDocument();
});

test('mismatched returned shipment project blocks confirmation',async()=>{
  fetch.mockResolvedValue(response({...match,matchedBatch:{...match.matchedBatch,project:'Другой объект'}}));
  render(<UnifiedReceiptReview API="/api" scan={scan}/>);
  fireEvent.change(await screen.findByLabelText('Фактически принято: Цемент'),{target:{value:'10'}});
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByRole('alert')).toHaveTextContent('Выбран другой объект, приёмка заблокирована');
  expect(screen.getByText('Подтвердить фактическую приёмку')).toBeDisabled();expect(fetch).toHaveBeenCalledTimes(1);
});

test('editing an ambiguous selected document clears its prior selection on fresh verification',async()=>{
  fetch.mockResolvedValueOnce(response({status:'ambiguous',candidateBatches:[candidate]}))
    .mockResolvedValueOnce(response(match)).mockResolvedValueOnce(response({status:'review'}));
  render(<UnifiedReceiptReview API="/api" scan={scan}/>);await chooseCandidate();
  await screen.findByLabelText('Фактически принято: Цемент');
  fireEvent.change(screen.getByLabelText('Номер документа'),{target:{value:'13'}});
  fireEvent.click(screen.getByText('Повторить проверку'));await screen.findByRole('alert');
  const payload=JSON.parse(fetch.mock.calls[2][1].body);
  expect(payload.document.waybillNumber).toBe('13');
  expect(payload).not.toHaveProperty('selectedBatchId');expect(payload).not.toHaveProperty('explicitSelectionConfirmed');
});

test('late selected-batch verification cannot replace another uploaded document',async()=>{
  let finish;fetch.mockResolvedValueOnce(response({status:'ambiguous',candidateBatches:[candidate]}))
    .mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce(response({status:'review'}));
  const view=render(<UnifiedReceiptReview API="/api" scan={scan}/>);await chooseCandidate();
  await waitFor(()=>expect(finish).toBeDefined());
  view.rerender(<UnifiedReceiptReview API="/api" scan={{...scan,originalUrls:['/different-original']}}/>);
  await screen.findByRole('alert');finish(response(match));
  await waitFor(()=>expect(screen.queryByLabelText('Фактически принято: Цемент')).not.toBeInTheDocument());
  expect(JSON.parse(fetch.mock.calls[2][1].body)).not.toHaveProperty('selectedBatchId');
});

test('source selected actual-waybill original requires same exact project ID',async()=>{
  fetch.mockResolvedValueOnce(response({url:'/invoice-original'})).mockResolvedValueOnce(response({ok:true,data:paymentScan.parsed}))
    .mockResolvedValueOnce(response({status:'source_selection',requiresWaybill:true,candidateBatches:[candidate]}));
  const view=render(<Scanner/>);pick(view.container);await chooseCandidate('Загрузить фактическую накладную');
  await screen.findByLabelText('Оригиналы документа');
  view.rerender(<Scanner projects={[{id:12,name:'Объект',companyId:7}]}/>);pick(view.container);
  expect(await screen.findByRole('alert')).toHaveTextContent('Объект выбранной отгрузки изменился');expect(fetch).toHaveBeenCalledTimes(3);
});

test('closing and reopening scan retains manual review changes',async()=>{
  fetch.mockResolvedValueOnce(response({url:'/original'})).mockResolvedValueOnce(response({ok:true,data:scan.parsed})).mockResolvedValueOnce(response(match));
  const view=render(<Scanner/>);pick(view.container);await screen.findByLabelText('Фактически принято: Цемент');
  fireEvent.change(screen.getByLabelText('Номер документа'),{target:{value:'MANUAL-KEPT'}});
  fireEvent.click(screen.getByText('Закрыть'));view.rerender(<Scanner showScanInvoice={false}/>);view.rerender(<Scanner showScanInvoice/>);
  expect(screen.getByLabelText('Номер документа')).toHaveValue('MANUAL-KEPT');expect(fetch).toHaveBeenCalledTimes(3);
});

test('zero accepted receipt exposes every saved original without another posting action', async()=>{
  fetch.mockResolvedValue(response({...match,matchedBatch:{...match.matchedBatch,lines:[{...match.matchedBatch.lines[0],receivedQuantity:0,receivedAt:'now',status:'Проблема',receiptOriginalUrls:['/tenant-files/3/content','/tenant-files/4/content']}]}}));
  render(<UnifiedReceiptReview API="/api" scan={scan}/>);
  await screen.findByText('Оригинал принятой поставки 1');
  expect(screen.getByText('Оригинал принятой поставки 2')).toBeInTheDocument();
  expect(screen.queryByText('Подтвердить фактическую приёмку')).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('manual receipt uploads an original and opens editable review without calling OCR',async()=>{
  fetch.mockResolvedValueOnce(response({url:'/original'})).mockResolvedValue(response({status:'review'}));
  const {container}=render(<Scanner newInvoice={{location:'Объект',manualReceiptReview:true,items:[]}}/>);
  pick(container);
  await screen.findByText(/Перенесите реквизиты/);
  await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls.map(call=>call[0])).toEqual(['/api/upload-photo','/api/warehouse-receipts/resolve']);
  expect(screen.getByRole('textbox',{name:'Номер документа'})).toHaveValue('');
});

test('late OCR sends the manually edited identity and rows to resolver and standalone receipt',async()=>{
  let finish;
  const next=jest.fn();
  fetch.mockResolvedValueOnce(response({url:'/original'}))
    .mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}))
    .mockResolvedValueOnce(response({status:'no_match'}));
  function EditableScanner() {
    const [draft,setDraft]=React.useState({location:'Объект',items:[]});
    const [busy,setBusy]=React.useState(false);
    return <><button onClick={()=>setDraft(prev=>({...prev,number:'MANUAL-99',supplierInn:'7709999999',buyerInn:'7701111111',items:[{name:'Ручная строка',quantity:'3',unit:'шт',price:'20'}]}))}>Править документ</button>
      <ScanInvoiceModal showScanInvoice setShowScanInvoice={()=>{}} setShowScannedInvoiceForm={()=>{}} C={{}} API="/api"
        projects={[{id:11,name:'Объект',companyId:7}]} companyId={7} newInvoice={draft} setNewInvoice={setDraft}
        scanningInvoice={busy} setScanningInvoice={setBusy} unifiedReceipt onStandaloneReceipt={next}/></>;
  }
  const {container}=render(<EditableScanner/>); pick(container);
  await waitFor(()=>expect(finish).toBeDefined()); fireEvent.click(screen.getByText('Править документ'));
  finish(response({ok:true,data:scan.parsed}));
  fireEvent.click(await screen.findByText('Оформить отдельный документ'));
  expect(JSON.parse(fetch.mock.calls[2][1].body).document).toEqual(expect.objectContaining({
    waybillNumber:'MANUAL-99',supplierInn:'7709999999',buyerInn:'7701111111',
    lines:[expect.objectContaining({materialName:'Ручная строка',quantity:'3'})],
  }));
  expect(next).toHaveBeenCalledWith(expect.objectContaining({number:'MANUAL-99',items:[expect.objectContaining({name:'Ручная строка',quantity:'3',price:'20'})]}));
});

test('filling without a file opens a supplier waybill and keeps no-supplier available', () => {
  render(<ScanInvoiceModal showScanInvoice setShowScanInvoice={() => {}} setShowScannedInvoiceForm={() => {}}
    C={{text:'#111', textSec:'#333', border:'#ccc', bg:'#fff'}} card={{}} btnG={{}} API="/api" projects={[]} companyId={2}
    newInvoice={{manualReceiptReview: true, location: 'Основной склад', date: '2026-12-12', items: []}}
    setNewInvoice={jest.fn()} scanningInvoice={false} setScanningInvoice={() => {}} unifiedReceipt />);
  expect(screen.getByText('Принять товар вручную')).toBeInTheDocument();
  expect(screen.queryByText('Прикрепить оригинал для ручного заполнения')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Заполнить без файла'}));
  expect(screen.getByLabelText('Тип документа')).toHaveValue('delivery_note');
  expect(screen.getByLabelText('ИНН поставщика')).toBeInTheDocument();
  expect(screen.getByLabelText('Поставщик')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Без поставщика'));
  expect(screen.getByLabelText('Тип документа')).toHaveValue('inventory_act');
  expect(screen.queryByLabelText('ИНН поставщика')).not.toBeInTheDocument();
});

test('manual entry confirms supplier, quantity and price without a file or buyer INN', () => {
  const onNewDocument = jest.fn();
  render(<UnifiedReceiptReview API="/api" scan={{
    manualEntry: true,
    parsed: { documentType: 'waybill', waybillNumber: 'QA-1', waybillDate: '2026-12-12', supplierInn: '7701234567', buyerInn: '', lines: [{ materialName: '', unit: 'шт', quantity: '', price: '' }] },
    originalUrls: [],
    location: 'Основной склад',
  }} onNewDocument={onNewDocument} onCancel={() => {}} />);
  fireEvent.change(screen.getByLabelText('Материал 1'), { target: { value: 'Цемент' } });
  fireEvent.change(screen.getByLabelText('Количество по документу 1'), { target: { value: '5' } });
  fireEvent.change(screen.getByLabelText('Цена 1'), { target: { value: '10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить приёмку' }));
  expect(onNewDocument).toHaveBeenCalledWith(expect.objectContaining({
    physicalReceiptConfirmed: true,
    manualQuantityConfirmed: true,
    totalWithVat: 50,
    receiptDocument: expect.objectContaining({ supplierInn: '7701234567', buyerInn: '' }),
  }));
  expect(screen.queryByText(/Оригинал документа не загружен/)).not.toBeInTheDocument();
});

test('review hint uses the current receipt button names', async () => {
  fetch.mockResolvedValue(response({status:'review', reason:'мало данных'}));
  render(<UnifiedReceiptReview API="/api" scan={scan} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('«Принять товар»');
  expect(screen.getByRole('alert')).toHaveTextContent('«Вручную»');
  expect(screen.queryByText(/Принять материал/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Ввести вручную/)).not.toBeInTheDocument();
});

test('scan 403 company_ai_disabled shows how to enable AI', async () => {
  fetch.mockResolvedValueOnce(response({url:'/original'})).mockResolvedValueOnce({
    ok:false, status:403, json:async()=>({code:'company_ai_disabled', detail:'Функция ИИ выключена для этой компании.'}),
  }).mockResolvedValue(response({status:'no_match'}));
  const {container}=render(<Scanner/>); pick(container);
  expect(await screen.findByRole('alert')).toHaveTextContent('Настройки компании');
  expect(screen.getByRole('alert')).toHaveTextContent('ИИ для компании');
});

test('manual supplier name and INN carry into the standalone invoice form', async () => {
  const next = jest.fn();
  render(<ScanInvoiceModal showScanInvoice setShowScanInvoice={() => {}} setShowScannedInvoiceForm={() => {}}
    C={{}} API="/api" projects={[]} companyId={2} suppliers={[{id: 15, companyId: 2, name: 'ООО Цемент', inn: '7701234567'}]}
    newInvoice={{manualReceiptReview: true, location: 'Основной склад', date: '2026-12-12', items: []}}
    setNewInvoice={jest.fn()} scanningInvoice={false} setScanningInvoice={() => {}} unifiedReceipt onStandaloneReceipt={next} />);
  fireEvent.click(screen.getByRole('button', {name: 'Заполнить без файла'}));
  fireEvent.change(screen.getByLabelText('Поставщик'), {target: {value: 'ООО Цемент'}});
  fireEvent.change(screen.getByLabelText('ИНН поставщика'), {target: {value: '7701234567'}});
  fireEvent.change(screen.getByLabelText('Материал 1'), {target: {value: 'Цемент'}});
  fireEvent.change(screen.getByLabelText('Единица 1'), {target: {value: 'меш'}});
  fireEvent.change(screen.getByLabelText('Количество по документу 1'), {target: {value: '4'}});
  fireEvent.change(screen.getByLabelText('Цена 1'), {target: {value: '520'}});
  fireEvent.click(screen.getByRole('button', {name: 'Подтвердить приёмку'}));
  expect(next).toHaveBeenCalledWith(expect.objectContaining({
    supplierId: 15,
    supplier: 'ООО Цемент',
    supplierInn: '7701234567',
    isNewSupplier: false,
    items: [expect.objectContaining({name: 'Цемент', unit: 'мешок', quantity: '4'})],
  }));
});

test('too many originals are rejected without partially uploading or recognizing a document',()=>{
  render(<Scanner/>);
  fireEvent.change(screen.getByLabelText('Оригиналы документа'),{target:{files:Array.from({length:9},(_,i)=>new File(['x'],`${i}.jpg`,{type:'image/jpeg'}))}});
  expect(screen.getByRole('alert')).toHaveTextContent('больше 8 файлов');
  expect(fetch).not.toHaveBeenCalled();
});

test.each([0,5,7,10])('OCR preserves the explicit VAT rate %s instead of replacing it with 22',async rate=>{
  const next=jest.fn();
  fetch.mockResolvedValueOnce(response({url:'/original'})).mockResolvedValueOnce(response({ok:true,data:{...scan.parsed,vat:`С НДС ${rate}%`,vatRate:rate,totalWithVat:100+rate,totalBase:100,totalVat:rate}}));
  const {container}=render(<Scanner onDocumentScanned={next}/>);pick(container);
  await waitFor(()=>expect(next).toHaveBeenCalled());
  expect(next.mock.calls[0][0].parsed.vat).toBe(`С НДС ${rate}%`);
});

test('partial delivery keeps the draft and requests accounting review without posting twice', async () => {
  const scan = {companyId:2, receiverId:9, location:'Объект', delivery:{id:15, materialName:'Труба', unit:'м', shippedQuantity:20}, originalUrls:[]};
  const done = jest.fn();
  fetch.mockResolvedValueOnce({ok:false, status:409, json:async()=>({detail:'Нужна сверка НДС'})})
    .mockResolvedValueOnce({ok:true, json:async()=>({taskId:87})});
  const view = render(<UnifiedReceiptReview API="/api" scan={scan} onConfirmed={done}/>);
  expect(screen.queryByText(/Сверяем документ/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Количество Труба'), {target:{value:'18'}});
  fireEvent.click(screen.getByText('Подтвердить приёмку'));
  await screen.findByText('Нужна сверка НДС');
  view.unmount();
  render(<UnifiedReceiptReview API="/api" scan={scan} onConfirmed={done}/>);
  expect(screen.getByLabelText('Количество Труба')).toHaveValue(18);
  expect(screen.getByText('Не хватает 2 м')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Передать бухгалтеру на сверку'));
  await screen.findByText(/поручение №87/);
  expect(fetch.mock.calls[1][0]).toBe('/api/supply-deliveries/15/shortage-review');
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({receivedQuantity:'18'});
  expect(done).not.toHaveBeenCalled();
  sessionStorage.clear();
});

test('a warehouse without a project provides a handoff note, not an invalid task', async () => {
  const scan = {companyId:2, receiverId:9, location:'Основной склад',
    delivery:{id:16, materialName:'Кабель', unit:'м', shippedQuantity:20}, originalUrls:[]};
  render(<UnifiedReceiptReview API="/api" scan={scan}/>);
  fireEvent.change(screen.getByLabelText('Количество Кабель'), {target:{value:'18'}});
  expect(screen.queryByText('Передать бухгалтеру на сверку')).not.toBeInTheDocument();
  expect(screen.getByLabelText(/Скопируйте для бухгалтера/).value).toContain('Не хватает 2 м');
  expect(fetch).not.toHaveBeenCalled();
  sessionStorage.clear();
});

const delivery = {id:123,materialName:'Кабель',unit:'м',shippedQuantity:20};
test.each([{}, {ok:false,detail:'Отказ склада'}, {ok:true}, {ok:true,delivery:{id:99},invoiceId:2}])(
  'unconfirmed HTTP 200 keeps actual quantity and shortage %j', async body => {
    const done = jest.fn();
    fetch.mockResolvedValueOnce(response(body));
    const draft = {companyId:5,receiverId:7,location:'Школа',delivery,originalUrls:[]};
    const view = render(<UnifiedReceiptReview API="/api" scan={draft} onConfirmed={done}/>);
    fireEvent.change(screen.getByLabelText('Количество Кабель'),{target:{value:'18'}});
    fireEvent.click(screen.getByText('Подтвердить приёмку'));
    await screen.findByText(/Сервер не подтвердил|Отказ склада/);
    expect(done).not.toHaveBeenCalled();
    view.unmount();
    render(<UnifiedReceiptReview API="/api" scan={draft} onConfirmed={done}/>);
    expect(screen.getByLabelText('Количество Кабель')).toHaveValue(18);
    expect(screen.getByText('Не хватает 2 м')).toBeInTheDocument();
    sessionStorage.clear();
  });

test('a confirmed full shortage needs no warehouse invoice', async () => {
  const done = jest.fn();
  fetch.mockResolvedValueOnce(response({ok:true,delivery:{id:123},invoiceId:null}));
  render(<UnifiedReceiptReview API="/api" scan={{delivery,originalUrls:[]}} onConfirmed={done}/>);
  fireEvent.change(screen.getByLabelText('Количество Кабель'),{target:{value:'0'}});
  fireEvent.click(screen.getByText('Подтвердить приёмку'));
  await waitFor(()=>expect(done).toHaveBeenCalledTimes(1));
});

test('matched document with no receipt for positive goods cannot complete', async () => {
  const done = jest.fn();
  fetch.mockResolvedValueOnce(response(match)).mockResolvedValueOnce(response({ok:true,warehouseInvoiceIds:[]}));
  render(<UnifiedReceiptReview API="/api" scan={scan} onConfirmed={done}/>);
  const qty = await screen.findByLabelText('Фактически принято: Цемент');
  fireEvent.change(qty,{target:{value:'8'}});
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Подтвердить фактическую приёмку'));
  await screen.findByText(/Сервер не подтвердил/);
  expect(qty).toHaveValue(8);
  expect(done).not.toHaveBeenCalled();
});

test('chief engineer cannot bypass a missing match or accept a different delivery', async () => {
  fetch.mockResolvedValueOnce(response({status:'no_match'})).mockResolvedValueOnce(response(match));
  const view = render(<UnifiedReceiptReview API="/api" scan={{...scan,delivery}} requiredDelivery={delivery}/>);
  await screen.findByText(/Поставка по накладной не найдена/);
  expect(screen.queryByText('Оформить отдельный документ')).toBeNull();
  expect(screen.queryByText('Подтвердить приёмку')).toBeNull();
  view.unmount();
  render(<UnifiedReceiptReview API="/api" scan={{...scan,delivery}} requiredDelivery={delivery}/>);
  await screen.findByText(/Накладная относится к другой поставке/);
  fireEvent.change(screen.getByLabelText('Фактически принято: Цемент'),{target:{value:'8'}});
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByText('Подтвердить фактическую приёмку')).toBeDisabled();
});

test('text-only PDF draft explicitly requires comparison with original', async () => {
  fetch.mockResolvedValue(response({status:'review'}));
  render(<UnifiedReceiptReview API="/api" scan={{
    ...scan, parsed:{...scan.parsed, recognition:{method:'pdf_text_ai'}},
  }}/>);
  expect(await screen.findByText(/PDF распознан только по тексту/)).toBeInTheDocument();
  expect(screen.queryByText('Оформить отдельный документ')).not.toBeInTheDocument();
});

test('uploads typed quality evidence in the matched company and leaves the waybill originals unchanged', async () => {
  const resolved = {...match, matchedBatch:{...match.matchedBatch, companyId:7, projectId:11, project:'Объект'}};
  fetch.mockResolvedValueOnce(response(resolved))
    .mockResolvedValueOnce(response({contentUrl:'/tenant-files/84/content'}))
    .mockResolvedValueOnce(response({ok:true, warehouseInvoiceIds:[91]}));
  const done = jest.fn();
  render(<UnifiedReceiptReview API="/api" scan={{...scan, companyId:7, projectId:11}} onConfirmed={done} />);
  const certificate = await screen.findByLabelText('Сертификат: Цемент');
  fireEvent.change(certificate, {target:{files:[new File(['fixture'], 'quality.pdf', {type:'application/pdf'})]}});
  await screen.findByText(/Сертификат · quality.pdf/);
  const [uploadUrl, upload] = fetch.mock.calls[1];
  expect(uploadUrl).toBe('/api/upload-photo');
  expect(upload.headers).toEqual({'X-Company-Id':'7', 'X-Company-Mode':'company'});
  expect(upload.body.get('projectId')).toBe('11');
  expect(upload.body.get('context')).toBe('receipt-quality');
  fireEvent.change(screen.getByLabelText('Фактически принято: Цемент'), {target:{value:'10'}});
  fireEvent.click(screen.getByLabelText(/Подтверждаю: поставка физически прибыла/));
  fireEvent.click(screen.getByRole('button', {name:'Подтвердить фактическую приёмку'}));
  await waitFor(() => expect(done).toHaveBeenCalled());
  const [confirmUrl, confirm] = fetch.mock.calls[2];
  expect(confirmUrl).toBe('/api/warehouse-receipts/confirm');
  expect(JSON.parse(confirm.body)).toMatchObject({
    originalUrls:['/original'],
    actualLines:[{deliveryId:1, qualityDocuments:[{kind:'certificate', url:'/tenant-files/84/content'}]}],
  });
});

test('receipt date is Russian, incomplete or impossible edits block posting the previous ISO day', async () => {
  fetch.mockResolvedValueOnce(response(match)).mockResolvedValueOnce(response(match)).mockResolvedValueOnce(response({ok:true,warehouseInvoiceIds:[42]}));
  render(<UnifiedReceiptReview API="/api" scan={scan}/>);
  const qty = await screen.findByLabelText('Фактически принято: Цемент');
  const date = screen.getByLabelText('Дата документа');
  const recheck = screen.getByText('Повторить проверку');
  const confirm = screen.getByText('Подтвердить фактическую приёмку');
  expect(date).toHaveValue('18.10.2026');
  expect(date).toHaveAttribute('placeholder','дд.мм.гггг');
  expect(screen.getByText(/от 18\.10\.2026/)).toBeInTheDocument();
  fireEvent.change(qty,{target:{value:'8'}});
  fireEvent.click(screen.getByRole('checkbox'));
  expect(confirm).toBeEnabled();
  for (const value of ['2','31.02.2026','']) {
    fireEvent.change(date,{target:{value}});
    expect(date).toHaveValue(value);
    expect(date).toHaveAttribute('aria-invalid','true');
    expect(recheck).toBeDisabled();
    expect(confirm).toBeDisabled();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    fireEvent.click(confirm);
    fireEvent.click(recheck);
    expect(fetch).toHaveBeenCalledTimes(1);
  }
  fireEvent.change(date,{target:{value:'29.02.2028'}});
  expect(date).toHaveValue('29.02.2028');
  expect(confirm).toBeDisabled();
  fireEvent.click(recheck);
  const newQty = await screen.findByLabelText('Фактически принято: Цемент');
  expect(JSON.parse(fetch.mock.calls[1][1].body).document.waybillDate).toBe('2028-02-29');
  fireEvent.change(newQty,{target:{value:'8'}});
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Подтвердить фактическую приёмку'));
  await screen.findByText(/Приёмка подтверждена/);
  expect(JSON.parse(fetch.mock.calls[2][1].body).document.waybillDate).toBe('2028-02-29');
});

test('manual receipt cannot continue with an incomplete date and sends the corrected canonical day', () => {
  const next=jest.fn();
  render(<UnifiedReceiptReview API="/api" scan={{...scan,manualEntry:true,originalUrls:[]}} onNewDocument={next}/>);
  const date=screen.getByLabelText('Дата документа');
  const confirm=screen.getByRole('button',{name:'Подтвердить приёмку'});
  fireEvent.change(date,{target:{value:'19.10'}});
  expect(confirm).toBeDisabled();fireEvent.click(confirm);expect(next).not.toHaveBeenCalled();
  fireEvent.change(date,{target:{value:'19102026'}});
  expect(date).toHaveValue('19.10.2026');expect(confirm).toBeEnabled();fireEvent.click(confirm);
  expect(next).toHaveBeenCalledWith(expect.objectContaining({receiptDocument:expect.objectContaining({waybillDate:'2026-10-19'})}));
});

test('payment invoice date is Russian and incomplete edit blocks selecting a source delivery', async () => {
  fetch.mockResolvedValue(response({status:'source_selection',candidateBatches:[candidate]}));
  const next=jest.fn();
  render(<UnifiedReceiptReview API="/api" scan={{...scan,parsed:{...scan.parsed,documentType:'payment_invoice',invoiceDate:'2026-10-01'}}} onWaybillRequired={next}/>);
  await screen.findByText(/Выберите отгрузку по счёту/);
  const date=screen.getByLabelText('Дата счёта');
  expect(date).toHaveValue('01.10.2026');
  fireEvent.click(screen.getByRole('radio'));
  fireEvent.click(screen.getByRole('checkbox'));
  const button=screen.getByText('Загрузить фактическую накладную');
  expect(button).toBeEnabled();
  fireEvent.change(date,{target:{value:'01.10.'}});
  expect(button).toBeDisabled();
  fireEvent.click(button);expect(next).not.toHaveBeenCalled();
  fireEvent.change(date,{target:{value:'01.10.2026'}});
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(button);
  expect(next).toHaveBeenCalledWith(expect.objectContaining({sourceInvoiceDocument:expect.objectContaining({invoiceDate:'2026-10-01'})}));
});


test('a different original resets the invalid date draft even when the recognized ISO date is the same', async () => {
  fetch.mockResolvedValue(response({status:'no_match'}));
  const next=jest.fn();
  const view=render(<UnifiedReceiptReview API="/api" scan={scan} onNewDocument={next}/>);
  const button=await screen.findByText('Оформить отдельный документ');
  fireEvent.change(screen.getByLabelText('Дата документа'),{target:{value:'18.10'}});
  expect(button).toBeDisabled();
  view.rerender(<UnifiedReceiptReview API="/api" scan={{...scan,originalUrls:['/new-original']}} onNewDocument={next}/>);
  const newButton=await screen.findByText('Оформить отдельный документ');
  expect(screen.getByLabelText('Дата документа')).toHaveValue('18.10.2026');
  expect(newButton).toBeEnabled();
  fireEvent.click(newButton);
  expect(next).toHaveBeenCalledWith(expect.objectContaining({originalUrls:['/new-original'],receiptDocument:expect.objectContaining({waybillDate:'2026-10-18'})}));
});

test('linked quantity-only receipt shows saved date read-only, not an editable ignored date', () => {
  render(<UnifiedReceiptReview API="/api" scan={{...scan, delivery:{id:15,materialName:'Цемент',unit:'т',shippedQuantity:10},originalUrls:[]}} onOptionalScan={jest.fn()}/>);
  expect(screen.getByText('Дата накладной поставщика: 18.10.2026')).toBeInTheDocument();
  expect(screen.queryByLabelText('Дата документа')).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Подтвердить приёмку'})).toBeEnabled();
});

test('scanned linked quantity fallback rejects impossible and edited dates', async () => {
  fetch.mockResolvedValue(response({status:'review'}));
  render(<UnifiedReceiptReview API="/api" scan={{...scan,delivery:{id:15,materialName:'Цемент',unit:'т',shippedQuantity:10}}}/>);
  await screen.findByRole('alert');
  const date=screen.getByLabelText('Дата документа'), button=screen.getByRole('button',{name:'Подтвердить приёмку'});
  for(const value of ['31.02.2026','29.12','abc','19.10.2026']){
    fireEvent.change(date,{target:{value}});
    expect(button).toBeDisabled();fireEvent.click(button);
  }
  expect(fetch.mock.calls.filter(call=>call[0].endsWith('/receive'))).toHaveLength(0);
});


test('linked scan without a recognized date opens the editor and uses the corrected date in full receipt confirmation', async () => {
  const done = jest.fn();
  const linked = { ...scan, parsed: { ...scan.parsed, date: '' }, delivery: {id: 1, materialName: 'Цемент', unit: 'т', shippedQuantity: 10} };
  fetch.mockResolvedValueOnce(response({status:'review', reasons:['invalid_waybill_identity']}))
    .mockResolvedValueOnce(response({...match, matchedBatch:{...match.matchedBatch, waybillDate:'2026-10-18'}}))
    .mockResolvedValueOnce(response({ok:true, warehouseInvoiceIds:[42]}));
  render(<UnifiedReceiptReview API="/api" scan={linked} onConfirmed={done}/>);
  await screen.findByRole('alert');
  const date = screen.getByLabelText('Дата документа');
  const editor = date.closest('details');
  const recheck = screen.getByRole('button',{name:'Повторить проверку'});
  const quantityOnly = screen.getByRole('button',{name:'Подтвердить приёмку'});
  expect(editor).toHaveAttribute('open');
  expect(screen.getByText(/Не удалось распознать дату/)).toBeInTheDocument();
  expect(quantityOnly).toBeDisabled();
  expect(recheck).toBeDisabled();
  fireEvent.change(date,{target:{value:'31.02.2026'}});
  expect(recheck).toBeDisabled();
  fireEvent.change(date,{target:{value:'18.10.2026'}});
  expect(editor).toHaveAttribute('open');
  expect(screen.getByText(/Дата введена. Нажмите/)).toBeInTheDocument();
  expect(quantityOnly).toBeDisabled();
  expect(recheck).toBeEnabled();
  fireEvent.click(recheck);
  const confirmation = await screen.findByRole('checkbox');
  const qty = screen.getByLabelText('Фактически принято: Цемент');
  expect(JSON.parse(fetch.mock.calls[1][1].body).document.waybillDate).toBe('2026-10-18');
  fireEvent.change(qty,{target:{value:'10'}});
  fireEvent.click(confirmation);
  fireEvent.click(screen.getByRole('button',{name:'Подтвердить фактическую приёмку'}));
  await screen.findByText(/Приёмка подтверждена/);
  expect(fetch.mock.calls.map(call=>call[0])).toEqual(['/api/warehouse-receipts/resolve','/api/warehouse-receipts/resolve','/api/warehouse-receipts/confirm']);
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({document:{waybillDate:'2026-10-18'}, originalUrls:['/original'], physicalReceiptConfirmed:true});
  expect(done).toHaveBeenCalledTimes(1);
});

test('missing scan date stays blocked if corrected identity still does not match', async () => {
  fetch.mockResolvedValueOnce(response({status:'review'})).mockResolvedValueOnce(response({status:'review'}));
  render(<UnifiedReceiptReview API="/api" scan={{...scan, parsed:{...scan.parsed,date:''},delivery:{id:1,materialName:'Цемент',unit:'т',shippedQuantity:10}}}/>);
  await screen.findByRole('alert');
  fireEvent.change(screen.getByLabelText('Дата документа'),{target:{value:'18.10.2026'}});
  fireEvent.click(screen.getByRole('button',{name:'Повторить проверку'}));
  await screen.findByRole('alert');
  expect(screen.getByRole('button',{name:'Подтвердить приёмку'})).toBeDisabled();
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('a recognized valid scan date does not automatically expand the editor', async () => {
  fetch.mockResolvedValue(response(match));
  render(<UnifiedReceiptReview API="/api" scan={scan}/>);
  await screen.findByLabelText('Фактически принято: Цемент');
  expect(screen.getByLabelText('Дата документа').closest('details')).not.toHaveAttribute('open');
  expect(screen.queryByText(/Не удалось распознать дату/)).not.toBeInTheDocument();
});
