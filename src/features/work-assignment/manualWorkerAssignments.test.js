import { isManualOffEstimateWork, manualWorkerAssignments } from './manualWorkerAssignments';

const context = {mode:'company', context:{}, selectedCompanyId:3, selectedCompany:{companyId:3,role:'мастер',active:true}};
const user = {id:5,role:'мастер'}, project = {id:9,companyId:3,name:'Объект'};
const contract = {id:7,companyId:3,projectId:9,contractorId:5,status:'Черновик',workPackage:'Основная'};
const item = {id:14,contractId:7,companyId:3,projectId:9,sourceType:'manual',estimateItemKey:'',name:'Уборка',unit:'ч',quantity:3,doneQuantity:1,priceBrigade:350,priceSmeta:500,workPackage:'Основная'};
const select = patch => manualWorkerAssignments({user,context,project,items:[item],contracts:[contract],...patch});

test('exposes exact manual contract item with own price but no customer money or estimate coordinates', () => {
  expect(select()).toEqual([{contractItemId:14,contractId:7,companyId:3,projectId:9,name:'Уборка',unit:'ч',quantity:3,confirmedQuantity:1,workPackage:'Основная',priceBrigade:350,sourceType:'manual'}]);
});

test.each(['legacy','pricelist','estimate',null,undefined])('does not infer manual source from empty estimate key: %s', sourceType => {
  expect(select({items:[{...item,sourceType}]})).toEqual([]);
});

test('no name matching or ambiguous identity', () => {
  expect(select({items:[{...item,projectId:10,projectName:'Объект'}]})).toEqual([]);
  expect(select({items:[{...item,companyId:4}]})).toEqual([]);
  expect(select({items:[item,{...item}]})).toEqual([]);
  expect(select({contracts:[contract,{...contract}]})).toEqual([]);
  expect(select({items:[{...item,estimateItemKey:'1:0:1'}]})).toEqual([]);
  expect(select({items:[{...item,workPackage:'Пакет-2'}]})).toEqual([]);
});

test('same item in another contract, company, project or cancelled contract is not offered', () => {
  for (const patch of [{contractorId:6},{companyId:4},{projectId:10},{status:'Аннулирован'},{status:'Завершён'},{status:'Расторгнут'},{status:null}]) {
    expect(select({contracts:[{...contract,...patch}]})).toEqual([]);
  }
});

test('contexts without verified exact active membership and worker identity cannot offer stored rows', () => {
  for (const patch of [{loading:true},{error:'failed'},{mode:'all_companies'},{selectedCompany:{companyId:4,role:'мастер'}},{selectedCompany:{companyId:3,role:'бухгалтер'}},{selectedCompany:{companyId:3,role:'мастер',active:false}}]) {
    expect(select({context:{...context,...patch}})).toEqual([]);
  }
  expect(select({user:{...user,id:6}})).toEqual([]);
  expect(select({project:{...project,companyId:4}})).toEqual([]);
});

test('price package stays in existing price list flow', () => {
  expect(select({items:[{...item,workPackage:'Прайс'}],contracts:[{...contract,workPackage:'Прайс'}]})).toEqual([]);
});

test('journal rows are labelled only from explicit manual source', () => {
  expect(isManualOffEstimateWork({issuedSource:'manual', workPackage:'Основная'})).toBe(true);
  expect(isManualOffEstimateWork({sourceType:'manual'})).toBe(true);
  expect(isManualOffEstimateWork({estimateId:null, contractItemId:14})).toBe(false);
  expect(isManualOffEstimateWork({issuedSource:'estimate'})).toBe(false);
});
