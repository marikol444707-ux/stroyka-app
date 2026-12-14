import * as XLSX from 'xlsx';
import {registryWorkbook} from './RegistryExcel';

test('workbook round trip keeps amounts numeric and user text inert', () => {
  const book = registryWorkbook(XLSX, 'Реестр', ['Получатель', 'Сумма, ₽'], [['=1+1', '398.22'], ['Б', 0]], 1);
  const file = XLSX.write(book, {type: 'array', bookType:'xlsx'});
  const sheet = XLSX.read(file, {type:'array', cellNF: true}).Sheets['Реестр'];
  expect(sheet.A2.t).toBe('s');
  expect(sheet.A2.f).toBeUndefined();
  expect(sheet.B2).toMatchObject({v:398.22, t:'n', z:'#,##0.00'});
  expect(sheet.B3.v).toBe(0);
});

test('payments CSV protects text and rounds each line before exporting',()=>{
 const {registryCsv}=require('./RegistryExcel');
 const csv=registryCsv(['Имя','Сумма'],[[' =1+1; "тест"',1.005],['Б',-2.375]],1);
 expect(csv).toContain('"\' =1+1; ""тест""";"1,01"');
 expect(csv).toContain('"Б";"-2,38"');
});
