import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {estimateStatusView} from '../utils/statusMetaUtils';
import GenerateEstimateModal from './GenerateEstimateModal';
import GeneratePricelistModal from './GeneratePricelistModal';
import {createGenerateEstimateForm, createGeneratePricelistForm} from '../features/estimates/estimateInitialForms';

const originalFetch = global.fetch;
const response = data => ({ok:true,json:async()=>data});
const generate = () => fireEvent.click(screen.getByText('Создать черновик'));

beforeEach(()=>{
  global.fetch = jest.fn();
  jest.spyOn(window,'alert').mockImplementation(()=>{});
});
afterEach(()=>{
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

test('an AI draft opens beside the active version without changing it or starting follow-up actions',async()=>{
  const current = Object.freeze({id:12,status:'Активная',revision:4});
  const update = jest.fn(), select = jest.fn();
  const form = {...createGenerateEstimateForm(),description:'Монтаж',status:'Активная'};
  global.fetch.mockResolvedValueOnce(response({ok:true,id:13,status:'Черновик',sections:[],affectedEstimates:[]}));
  render(<GenerateEstimateModal C={{}} API="" showGenerateEstimate generateForm={form}
    setGenerating={jest.fn()} projects={[]} pricelists={[]} estimatePackages={['Основная']}
    enrichEstimateMeasurementBasis={value=>value} setEstimatesList={update}
    setSelectedEstimate={select} setShowGenerateEstimate={jest.fn()}/>);
  generate();
  await waitFor(()=>expect(select).toHaveBeenCalled());
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).status).toBe('Черновик');
  const result = update.mock.calls[0][0]([current]);
  expect(result).toEqual([current,expect.objectContaining({id:13,status:'Черновик'})]);
  expect(result[0]).toBe(current);
  expect(estimateStatusView(result[1],[result[1]]).label).toBe('Черновик');
  expect(select).toHaveBeenCalledWith(result[1]);
});

function openPrices() {
  const close = jest.fn(), loadAll = jest.fn(), select = jest.fn();
  const form = {...createGeneratePricelistForm(),description:'Монтаж'};
  global.fetch.mockResolvedValueOnce(response({ok:true,name:'Монтаж',companyId:7,
    items:[{name:'Кабель',unit:'м',price:null,category:'Электрика'}]}));
  render(<GeneratePricelistModal C={{}} API="" showGeneratePricelist generatePricelistForm={form}
    setGeneratingPricelist={jest.fn()} setShowGeneratePricelist={close}
    loadAll={loadAll} loadPricelistItems={jest.fn()} setSelectedPricelist={select}/>);
  generate();
  return {close,loadAll,select};
}

test('discarding the preview leaves the directory alone',async()=>{
  const {close,loadAll,select} = openPrices();
  await screen.findByText('Сохранить прайс');
  fireEvent.click(screen.getByText('Отмена'));
  expect(close).toHaveBeenCalledWith(false);
  expect(loadAll).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('a missing price blocks saving and edits reset approval before a single manual save',async()=>{
  const {select} = openPrices();
  const save = await screen.findByText('Сохранить прайс');
  const confirm = screen.getByRole('checkbox');
  expect(confirm).toBeDisabled();
  const price = screen.getByLabelText('Цена Кабель');
  fireEvent.change(price,{target:{value:'10'}});
  fireEvent.click(confirm);
  expect(save).toBeEnabled();
  fireEvent.change(price,{target:{value:'15.25'}});
  expect(confirm).not.toBeChecked();
  expect(save).toBeDisabled();
  fireEvent.click(confirm);
  global.fetch.mockResolvedValueOnce(response({id:5,name:'Монтаж'}));
  fireEvent.click(save);
  await waitFor(()=>expect(select).toHaveBeenCalledWith({id:5,name:'Монтаж'}));
  expect(global.fetch.mock.calls.map(call=>call[0])).toEqual(['/ai-generate-pricelist','/pricelists']);
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toMatchObject({
    pricesConfirmed:true,draftCompanyId:7,reviewedItems:[{name:'Кабель',unit:'м',price:15.25}],
  });
});
