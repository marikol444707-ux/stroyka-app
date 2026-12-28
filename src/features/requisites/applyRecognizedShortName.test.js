import {applyRecognizedForm,companyFormFromRecognition,counterpartyValuesFromRecognition} from './applyRecognizedForm';

const fullName='Общество с ограниченной ответственностью «Учебный подряд»';
const shortName='ООО «УП»';

test('parsed company card maps separate full and short names into both forms',()=>{
  const result={form:{name:fullName,fullName,shortName,inn:'1234567890'}};
  expect(companyFormFromRecognition(result)).toMatchObject({fullName,shortName,inn:'1234567890'});
  expect(counterpartyValuesFromRecognition(result)).toMatchObject({
    counterparty_full_name:fullName,counterparty_short_name:shortName,counterparty_name:fullName,
  });
  expect(applyRecognizedForm({fullName:'',shortName:''},companyFormFromRecognition(result))).toMatchObject({fullName,shortName});
});
test('already typed short name is not overwritten by recognition',()=>{
  expect(applyRecognizedForm({shortName:'Ручное'},companyFormFromRecognition({form:{name:fullName,shortName}})).shortName).toBe('Ручное');
});
test('older recognition response falls back to full name, extracted explicit short name is supported',()=>{
  expect(companyFormFromRecognition({extracted:{counterpartyName:fullName}}).shortName).toBe(fullName);
  expect(counterpartyValuesFromRecognition({extracted:{counterpartyName:fullName,counterpartyShortName:shortName}}).counterparty_short_name).toBe(shortName);
});
