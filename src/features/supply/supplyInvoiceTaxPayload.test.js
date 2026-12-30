/* global globalThis */
import {createSupplyActions} from './supplyActions';

test('invoice submission preserves exact tax strings and original quote positions',async()=>{
  const originalFetch=global.fetch;
  const originalFlag=process.env.REACT_APP_SUPPLIER_VAT_RECEIPTS_ENABLED;
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({id:9})});
  process.env.REACT_APP_SUPPLIER_VAT_RECEIPTS_ENABLED='true';
  try {
    const actions=createSupplyActions({API:'/api',newOfferInvoice:{invoiceNumber:'TEST',
      amount:'12.30',vatAmount:'0.01',lineTaxes:[{sourceOfferPosition:7,vatAmount:'0.01'},
        {sourceOfferPosition:2,vatAmount:'0.00'}]},notify:jest.fn(),setInvoicingOfferId:jest.fn(),
      setNewOfferInvoice:jest.fn(),refreshData:jest.fn()});
    await actions.createInvoiceFromOffer(4);
    const body=JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body).toMatchObject({amount:'12.30',vatAmount:'0.01',lineTaxes:[
      {sourceOfferPosition:7,vatAmount:'0.01'},{sourceOfferPosition:2,vatAmount:'0.00'}]});
  } finally {
    global.fetch=originalFetch;
    if(originalFlag===undefined)delete process.env.REACT_APP_SUPPLIER_VAT_RECEIPTS_ENABLED;
    else process.env.REACT_APP_SUPPLIER_VAT_RECEIPTS_ENABLED=originalFlag;
  }
});

test('taxable quote requires a stated tax and confirmation of an explicit zero', async () => {
  const originalFetch = global.fetch;
  const alert = jest.spyOn(window, 'alert').mockImplementation(() => {});
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  global.fetch = jest.fn();
  try {
    for (const vatAmount of ['', '0.00']) {
      const actions = createSupplyActions({API:'/api', newOfferInvoice:{
        invoiceNumber:'TEST', amount:'200', vatAmount,
      }});
      await actions.createInvoiceFromOffer(4, {vatIncluded:true});
    }
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('Заполните сумму НДС'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(global.fetch).not.toHaveBeenCalled();
  } finally {
    alert.mockRestore();
    confirm.mockRestore();
    global.fetch = originalFetch;
  }
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));

test('mixed invoice requires exact totals, zero is explicit and positions may be sparse', async () => {
  const old = {...process.env};
  const oldFetch = global.fetch;
  const alert = jest.spyOn(window,'alert').mockImplementation(()=>{});
  global.fetch = jest.fn().mockResolvedValue({ok:true,json:async()=>({id:9})});
  process.env.REACT_APP_SUPPLIER_VAT_RECEIPTS_ENABLED = 'true';
  try {
    const submit = lineTaxes => createSupplyActions({API:'/api',newOfferInvoice:{invoiceNumber:'Test',
      amount:'12.30',vatAmount:'0.30',lineTaxes},notify:jest.fn(),setInvoicingOfferId:jest.fn(),
      setNewOfferInvoice:jest.fn(),refreshData:jest.fn()}).createInvoiceFromOffer(4, {
      vatIncluded:true, quoteItems:[{quotePosition:8},{quotePosition:3},{quotePosition:0}]});
    const lines = [{sourceOfferPosition:0,vatAmount:'0.10'}, {sourceOfferPosition:8,vatAmount:'0.2'}];
    await submit(lines);
    for (const vatAmount of ['','0.01','0.001','-0.1']) await submit([...lines,{sourceOfferPosition:3,vatAmount}]);
    await submit([...lines,{sourceOfferPosition:8,vatAmount:'0'}]);
    expect(global.fetch).not.toHaveBeenCalled();
    await submit([...lines,{sourceOfferPosition:3,vatAmount:'0.00'}]);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  } finally {
    process.env = old;
    global.fetch = oldFetch;
    alert.mockRestore();
  }
});
