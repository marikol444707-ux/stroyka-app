import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {initialMapping,mappedEstimate} from '../features/estimates/documentImport';
import {createEstimatePageActions} from '../features/estimates/estimatePageActions';
import EstimateColumnImport from './EstimateColumnImport';
import GenerateEstimateModal from './GenerateEstimateModal';

const oldFetch=global.fetch;
const reply=json=>({ok:true,json:async()=>json});
const project={id:7,companyId:2,name:'Корпус'};
const rows=[['Наименование','Цена','Количество','Единица','Сумма','Код'],
  ['Монтаж','1 000,50','1,5','100 м','1500,75','А1'],['Итого','','1','шт','1500,75'],
  ['Без количества','10','','шт'],['Линия','10','1','м','11'],['Провод','','3','м']];
beforeEach(()=>{
  global.fetch=jest.fn();
  jest.spyOn(window,'alert').mockImplementation(()=>{});
});
afterEach(()=>{global.fetch=oldFetch;jest.restoreAllMocks();});

test('mapped data preserves scaled volume, warns on totals, missing and conflicting prices',()=>{
  const map=initialMapping(rows);
  const {items,meta}=mappedEstimate({rows},map);
  expect(items).toHaveLength(3);
  expect(items[0]).toMatchObject({quantity:150,rawQuantity:1.5,unit:'м',total:1500.75,sourceCode:'А1'});
  expect(meta.warning).toContain('3, 4');
  expect(meta.warning).toContain('строках 6');
  expect(meta.warning).toContain('строках 5');
  expect(()=>mappedEstimate({rows},{...map,columns:map.columns.map(()=>0)})).toThrow(/отдельная/);
  expect(()=>mappedEstimate({rows},{...map,start:0})).toThrow(/номер/);
});

test('review a custom mapping, then persist exactly one draft without AI requests',async()=>{
  global.fetch.mockResolvedValueOnce(reply({rows:[['шт','2','Труба','200']],source:'PDF'}));
  const submit=jest.fn();
  render(<EstimateColumnImport API="/api" companyId={2} onReset={jest.fn()} onFileChange={submit}/>);
  fireEvent.change(screen.getByLabelText(/PDF с текстом/),{target:{files:[new File(['test'],'local.pdf')]}});
  const show=await screen.findByRole('button',{name:/Предпросмотр по колонкам/});
  fireEvent.click(show);
  expect(await screen.findByRole('alert')).toHaveTextContent(/количество/);
  expect(submit).not.toHaveBeenCalled();
  ['Единица','Количество','Наименование','Цена'].forEach((label,i)=>
    fireEvent.change(screen.getByLabelText(label),{target:{value:String(i)}}));
  fireEvent.click(show);
  await waitFor(()=>expect(submit).toHaveBeenCalledTimes(1));
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const noop=jest.fn();
  const actions=createEstimatePageActions({
    API:'/api',newEstimate:{projectId:7,status:'Активная'},projects:[project],canActivateEstimate:true,
    nextEstimateVersionFor:()=> '2.0',enrichEstimateMeasurementBasis:sections=>sections,
    setImportValidating:noop,setEstimatesList:noop,setSelectedEstimate:noop,setEstimatesTab:noop,
    estimatesList:[],estimateQualityRows:()=>[],setImportValidationWarnings:noop,
    readApiResult:r=>r.json(),companyContext:{selectedCompanyId:2},
  });
  const draft=await actions.handleEstimateImportFile(submit.mock.calls[0][0]);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(draft.est).toMatchObject({companyId:2,projectId:7,status:'Черновик'});
  expect(draft.est.sections[0].items[0]).toMatchObject({name:'Труба',quantity:2,lineTotal:400});
  global.fetch.mockResolvedValueOnce(reply({id:31,revision:1}));
  expect(await actions.saveImportedEstimate(draft)).toBe(true);
  expect(global.fetch.mock.calls.map(([url])=>url)).toEqual(['/api/parse-smeta?preview=columns','/api/estimates']);
  expect(JSON.parse(global.fetch.mock.calls[1][1].body).status).toBe('Черновик');
});

function setup(companyId=2) {
  const onSelect=jest.fn();
  const form={projectId:'7',projectName:project.name,pricelistId:'',name:'Проект',description:'',area:''};
  const preview={ok:true,previewOnly:true,projectId:7,companyId,status:'Черновик',name:'Смета',
    sections:[{name:'Кабель',items:[{name:'Монтаж',quantity:3,unit:'м',itemType:'work',priceWork:50}]}]};
  global.fetch.mockResolvedValueOnce(reply({text:'Кабель 3 м'})).mockResolvedValueOnce(reply(preview));
  render(<GenerateEstimateModal showGenerateEstimate companyId={2} setShowGenerateEstimate={jest.fn()}
    setGenerating={jest.fn()} C={{}} generateForm={form} setGenerateForm={jest.fn()}
    projects={[project]} pricelists={[]} estimatePackages={[]} nextEstimateVersionFor={()=> '1'}
    API="/api" enrichEstimateMeasurementBasis={s=>s} setEstimatesList={jest.fn()} setSelectedEstimate={onSelect}/>);
  fireEvent.change(screen.getByLabelText(/Проект или ведомость/),{target:{files:[new File(['test'],'project.pdf')]}});
  return onSelect;
}

test('PDF text is editable before sending and only reviewed sections are saved',async()=>{
  const onSelect=setup();
  const source=await screen.findByDisplayValue('Кабель 3 м');
  expect(global.fetch).toHaveBeenCalledTimes(1);
  fireEvent.change(source,{target:{value:'Открытая ведомость'}});
  fireEvent.click(screen.getByText('Сформировать предпросмотр'));
  expect(await screen.findByText(/Монтаж/)).toHaveTextContent('3 м');
  expect(global.fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toMatchObject({sourceText:'Открытая ведомость',companyId:2});
  expect(onSelect).not.toHaveBeenCalled();
  global.fetch.mockResolvedValueOnce(reply({id:29,revision:1,affectedEstimates:[]}));
  fireEvent.click(screen.getByText('Сохранить черновик'));
  await waitFor(()=>expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({id:29,status:'Черновик'})));
  expect(global.fetch.mock.calls.map(([url])=>url)).toEqual(['/api/parse-smeta?preview=source','/api/ai-generate-estimate','/api/estimates']);
  expect(JSON.parse(global.fetch.mock.calls[2][1].body)).not.toHaveProperty('sourceText');
});

test('generation response from a different company cannot be confirmed',async()=>{
  setup(8);
  await screen.findByDisplayValue("Кабель 3 м");
  fireEvent.click(await screen.findByText('Сформировать предпросмотр'));
  await waitFor(()=>expect(window.alert).toHaveBeenCalled());
  expect(screen.queryByText('Сохранить черновик')).toBeNull();
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('an Excel exponent survives mapping and an invalid exponent is reported',()=>{
  const grid=[rows[0],['Доля','100000','1e-05','т'],['Доля','1','2,5E+1','кг'],['Ошибка','10','1e500','т']];
  const {items,meta}=mappedEstimate({rows:grid,source:'Excel'},initialMapping(grid));
  expect(items.map(row=>row.quantity)).toEqual([0.00001,25]);
  expect(items[0].lineTotal).toBe(1);
  expect(meta.warning).toContain('4');
});

test('PDF quantities scale once and missing totals round to kopecks per original unit',()=>{
  const grid=[['Монтаж кабеля','100 м','2,5','137,35'],['Прокладка','м','1','1,005']];
  const {items}=mappedEstimate({rows:grid,source:'PDF'},{columns:[-1,-1,0,1,2,3,-1,-1],start:1});
  expect(items[0]).toMatchObject({rawUnit:'100 м',quantity:250,rawQuantity:2.5,unit:'м',lineTotal:343.38});
  expect(items[1].total).toBe(1.01);
});
