import {buildWaybillDraft,waybillCompanyId} from './waybillDraft';

const context={mode:'company',selectedCompanyId:2,selectedCompany:{companyId:2,role:'бухгалтер'}};
test('paper form contains scoped profile and blank actual transport, medical and driver evidence',()=>{
  const text=buildWaybillDraft(context,{companyId:2,fullName:'ООО <Тест>',legalAddress:'Адрес',phone:'Телефон',ogrn:'123'});
  expect(text).toContain('ООО &lt;Тест&gt;');
  for(const field of ['Срок действия','Вид перевозки','Сообщение','Одометр при выпуске','Одометр при возврате','СНИЛС','Медосмотр перед','Медосмотр после','Водительское удостоверение','Приём-передача']) expect(text).toContain(field);
  expect(text).not.toContain('допущен');
  expect(text).toContain('не подтверждает выпуск');
});
test('refuses other tenant, global mode, missing company metadata and unauthorized role',()=>{
  const profile={companyId:2,fullName:'Компания'};
  expect(buildWaybillDraft(context,{...profile,companyId:3})).toBeNull();
  expect(buildWaybillDraft(context,{companyId:2})).toBeNull();
  expect(waybillCompanyId({...context,mode:'all_companies'})).toBeNull();
  expect(waybillCompanyId({...context,selectedCompany:{companyId:2,role:'прораб'}})).toBeNull();
  expect(waybillCompanyId({...context,selectedCompany:{companyId:3,role:'директор'}})).toBeNull();
});
