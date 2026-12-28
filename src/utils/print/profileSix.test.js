import * as forms from './regulatoryDocumentBuilders';
import {buildMasterActDocContent,buildBrigadeActDocContent} from './contractorActDocumentBuilders';
import {buildMaterialNormCoverageDocContent} from './estimateControlDocumentBuilders';

const project={id:1,name:'Тестовый объект',companyId:1};
const context={companyName:'Старая подпись',companyRequisites:{fullName:'Тестовая компания',inn:'0000000000'},projects:[project]};
test.each([
 ['KS14', [project]],['IGD',[project.name]],['M2',[{},[],project.name,'Пример','']],
 ['AOSK',[project.name]],['KS11',[project]],['SpecJournal',[project.name,'Общий']],
 ['SupplementaryAgreement',[{},project]],['ExecPackage',[project]],
 ['SupervisorMonthlyReport',[project,'','']],['Inventory',[{},[]]],['Prescription',[{}]],
 ['Pricelist',[{},[]]],['PositionInstruction',['мастер','Пример']],['Passport',[project]],
])('draft %s uses the company profile', (key,args)=>{
  const scopedContext=['KS14','KS11'].includes(key) ? {...context,companyRequisites:{...context.companyRequisites,companyId:1}} : context;
  const html=forms['build'+key+'DocContent'](...args,scopedContext);
  expect(html).toContain('Тестовая компания');
  expect(html).not.toContain('Старая подпись');
});
test.each([
 ['master',buildMasterActDocContent,[{}]],['brigade',buildBrigadeActDocContent,[{}]],
 ['TB',forms.buildTBContentDoc,[{companyId:1}]],['norms',buildMaterialNormCoverageDocContent,[project.name,[]]],
])('company name in %s',(key,build,args)=>{
  const scopedContext=key==='TB'?{...context,companyRequisites:{...context.companyRequisites,companyId:1}}:context;
  expect(build(...args,scopedContext)).toContain('Тестовая компания');
});

test('draft VATBook uses the company profile',()=>{
  const sources={...context,companyId:1,companyRequisites:{...context.companyRequisites,companyId:1},
    supplierInvoices:[],projectDocuments:[],rates:{}};
  const html=forms.buildVATBookDocContent('2026-01-01','2026-03-31',sources);
  expect(html).toContain('Тестовая компания');
  expect(html).not.toContain('Старая подпись');
  expect(html).not.toContain('role="alert"');
});
