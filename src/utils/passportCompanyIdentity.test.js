import {passportCompanyIdentity} from './passportCompanyIdentity';
const project={id:11,companyId:2};
const company={companyId:2,companyName:'ООО Кабинет',shortName:'Кабинет'};
const ctx={mode:'company',selectedCompanyId:2,selectedCompany:company};
const profile={companyId:2,fullName:'ООО Юридическое'};
test('passport takes an exact loaded profile when available',()=>{
  expect(passportCompanyIdentity(project,ctx,profile)).toEqual({
    companyRequisites:{fullName:'ООО Юридическое'},companyName:'',
  });
});
test('fresh login uses only the exact company display name, visibly not legal requisites',()=>{
  for(const unavailable of [undefined,{companyId:2},{companyId:3,fullName:'Чужое ООО'}]) {
    expect(passportCompanyIdentity(project,ctx,unavailable)).toEqual({
      companyRequisites:{},companyName:'ООО Кабинет (название из кабинета; реквизиты не загружены)',
    });
  }
});
test('switches and ambiguous or inactive company identities cannot borrow any name',()=>{
  for(const [p,c] of [
    [{id:11,companyId:3},ctx],
    [{id:11,companyId:2,company_id:3},ctx],
    [project,{...ctx,selectedCompanyId:3}],
    [project,{...ctx,loading:true}],
    [project,{...ctx,mode:'all'}],
    [project,{...ctx,selectedCompany:{...company,companyActive:false}}],
    [project,{...ctx,selectedCompany:{...company,company_id:3}}],
  ]) expect(passportCompanyIdentity(p,c,profile)).toEqual({companyRequisites:{},companyName:''});
});
