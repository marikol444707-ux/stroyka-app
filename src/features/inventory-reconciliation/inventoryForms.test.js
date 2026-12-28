import { buildInventoryForm } from './inventoryForms';
import { sanitizeDocumentHtml } from '../../utils/safeHtml';

const inventory = { id: 41, project: 'Объект А', date: '2026-12-01', state:'approved', status:'Утверждена',
  company:{id:5, fullName:'ООО <Тест>', okpo:'00123456'} };
const material = {kind:'material', name:'Кабель <ВВГ>', unit:'м', expected:'2.3', actual:'2.2', price:98765};
const rows = [material, {...material, name:'Цемент', expected:'2', actual:0},
  {...material,name:'Краска',expected:'1',actual:'1,75'}, {...material,name:'Гвозди',actual:'2.3'},
  {...material,name:'Песок',actual:null}, {kind:'tool',name:'Дрель',condition:'missing'}];
const printedForm = (form, items=rows) => sanitizeDocumentHtml(buildInventoryForm(form,{inventory,rows:items},5,41));
const cells = html => Array.from(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('tbody tr'),
  row => Array.from(row.cells, cell => cell.textContent));

test('ИНВ-3 сохраняет ноль, оставляет непроверенную позицию пустой, экранирует поля', () => {
  const html = printedForm('ИНВ-3');
  expect(html).toContain('0317004');
  expect(html).toContain('00123456');
  expect(html).toContain('ООО &lt;Тест&gt;');
  expect(html).toContain('Пересчёт не завершён');
  expect(html).not.toMatch(/Дрель|98765|NaN/);
  const items = cells(html);
  expect(items).toHaveLength(5);
  expect(items[0]).toEqual(['1','','Кабель <ВВГ>','','','м','','','','2,2','','2,3','']);
  expect(items[1][9]).toBe('0');
  expect(items[4][9]).toBe('');
});

test('ИНВ-19 включает только пересчитанные расхождения и отделяет недостачи от излишков', () => {
  const html = printedForm('ИНВ-19');
  expect(html).toContain('0317017');
  expect(html).not.toMatch(/Гвозди|Дрель|Песок|98765|NaN/);
  const lines = cells(html);
  expect(lines[0].slice(7)).toEqual(['','','0,1','']);
  expect(lines[1].slice(7)).toEqual(['','','2','']);
  expect(lines[2].slice(7)).toEqual(['0,75','','','']);
  expect(lines).toHaveLength(9);
  expect(printedForm('ИНВ-19',[rows[3]])).toContain('Расхождений по материалам нет');
  expect(printedForm('ИНВ-19',[rows[4]])).not.toContain('Расхождений по материалам нет');
  expect(printedForm('ИНВ-19',[])).toContain('Бланк для ручного заполнения');
});

test('чужая компания, другой номер, испорченные количества и неподтверждённая принадлежность архивной строки', () => {
  const legacy={id:41,company_id:5,legacy:true};
  const item={inventory_id:41,company_id:5,material_name:'Блок',expected:1,actual:2};
  const print = (inv, row) => buildInventoryForm('ИНВ-3',{inventory:inv,rows:[row]},5,41);
  expect(print(legacy,item)).toContain('Блок');
  expect(print(legacy,item)).not.toContain('00123456');
  expect(() => print({...inventory,id:42},material)).toThrow();
  expect(() => print({...inventory,company:{id:6}},material)).toThrow();
  expect(() => print(inventory,{...material,actual:'???'})).toThrow();
  expect(() => print(legacy,{...item,inventory_id:42})).toThrow();
  expect(() => print(legacy,{...item,company_id:7})).toThrow();
  expect(() => print(legacy,{...item,company_id:null})).toThrow();
});

test('архивная опись и сличение сохраняют точность дробных количеств, включая экспоненциальную запись', () => {
  const data = {inventory:{id:41,company_id:5,legacy:true}, rows:[
    {inventory_id:41,company_id:5,material_name:'А',expected:1.2345677,actual:1.2345678},
    {inventory_id:41,company_id:5,material_name:'Б',expected:3e-8,actual:1e-8},
    {inventory_id:41,company_id:5,material_name:'В',expected:1.23,actual:'1,2300000'},
  ]};
  const print = id => cells(buildInventoryForm(id,data,5,41));
  expect(print('ИНВ-3')[0].slice(9,12)).toEqual(['1,2345678','','1,2345677']);
  expect(print('ИНВ-19').slice(0,2).map(row => row.slice(7,10))).toEqual([
    ['0,0000001','',''], ['','','0,00000002'],
  ]);
  expect(print('ИНВ-19').some(row => row[1] === 'В')).toBe(false);
  expect(() => printedForm('ИНВ-3',[{...material,actual:'1.2345678'}])).toThrow();
});

test('открытая ведомость прежнего формата печатается как черновик с текущими реквизитами',()=>{
  const data={inventory:{id:41,company_id:5,legacy:true,status:'Открыта',
    draftCompany:{id:5,fullName:'Тестовая организация',okpo:'00123456'}},
    rows:[{inventory_id:41,company_id:5,material_name:'Блок',expected:2,actual:1}]};
  for (const form of ['ИНВ-3','ИНВ-19']) {
    const html=buildInventoryForm(form,data,5,41);
    expect(html).toContain('Тестовая организация');
    expect(html).toContain('00123456');
    expect(html).toContain('не зафиксированы при создании');
    expect(html).not.toContain('Прежняя ведомость.');
    expect(()=>buildInventoryForm(form,{...data,inventory:{...data.inventory,draftCompany:{id:6}}},5,41)).toThrow();
    expect(()=>buildInventoryForm(form,{...data,inventory:{...data.inventory,status:'Завершена'}},5,41)).toThrow();
  }
});
