import { buildJPRDocContent, buildExecPackageDocContent, buildTBContentDoc } from './printDocumentBuilders';
const project={id:11,companyId:2,name:'Same name'};
const rows=[{id:1,companyId:2,projectId:11,project:'Old name'},
  {id:2,companyId:3,projectId:12,project:'Same name'},
  {id:3,project:'Same name'}];
test.each([buildJPRDocContent,buildExecPackageDocContent])('safety counts in related prints use exact ownership', build => {
  const doc=new DOMParser().parseFromString(build(project,{tbJournal:rows}),'text/html');
  const row=[...doc.querySelectorAll('tr')].find(row => row.textContent.includes('Журнал инструктажей ТБ'));
  expect(row).toBeTruthy();
  const cells=[...row.querySelectorAll('td')].map(cell => cell.textContent);
  expect(cells[cells.indexOf('Журнал инструктажей ТБ')+1]).toBe('1');
});

test('safety print preserves the saved program, instruction, instructor and participants as text', () => {
  const html=buildTBContentDoc({type:'Вводный инструктаж',project:'Object <b>one</b>',date:'2026-11-09',
    program:'Saved program\nSecond step',instructionText:'Saved instruction <img src=x onerror=alert(1)>',
    instructor:'Instructor <script>bad()</script>',participants:['Person <em>one</em>']});
  const doc=new DOMParser().parseFromString(html,'text/html');
  expect(doc.body.textContent).toContain('Saved program');
  expect(doc.body.textContent).toContain('Saved instruction <img src=x onerror=alert(1)>');
  expect(doc.body.textContent).toContain('Instructor <script>bad()</script>');
  expect(doc.body.textContent).toContain('Person <em>one</em>');
  expect(doc.body.textContent).toContain('Object <b>one</b>');
  expect(doc.querySelector('img,script,em')).toBeNull();
  expect(doc.body.textContent).not.toContain('Работник обязан соблюдать правила внутреннего');
});

test('safety print keeps date, activity, participants and signature state', () => {
  const html=buildTBContentDoc({type:'Повторный инструктаж',project:'Школа',date:'2026-12-01',
    instructor:'Инженер',participants:['Иванов'],
    attendance:{members:[{name:'Петров',confirmedAt:'2026-12-01'},{name:'Сидоров'}]}});
  const doc=new DOMParser().parseFromString(html,'text/html');
  expect(doc.body.textContent).toContain('ПОВТОРНЫЙ ИНСТРУКТАЖ');
  expect(doc.body.textContent).toContain('2026-12-01');
  expect(doc.body.textContent).toContain('Иванов');
  expect(doc.body.textContent).toContain('Без электронного подтверждения');
  expect(doc.body.textContent).toContain('Ознакомлен');
  expect(doc.body.textContent).toContain('Не ознакомлен');
});

test('current reference and missing compulsory details are explicit, not fabricated',()=>{
  const html=buildTBContentDoc({companyId:2,type:'Внеплановый инструктаж',project:'Школа',date:'2026-12-01',
    instructor:'Инженер',attendance:{members:[{name:'Работник',confirmedAt:'2026-12-01'}]}},
    {companyRequisites:{companyId:2,fullName:'ООО Учебное'}});
  const doc=new DOMParser().parseFromString(html,'text/html');
  expect(doc.body.textContent).toContain('ПП РФ от 24.12.2021 № 2464');
  expect(doc.body.textContent).toContain('Наименование утверждённого локального акта');
  expect(doc.body.textContent).toContain('Причина инструктажа');
  expect(doc.body.textContent).toContain('Дата рождения');
  expect(doc.body.textContent).toContain('Текст проведённого инструктажа не сохранён');
  expect(doc.body.textContent).not.toContain('ГОСТ 12.0.004-2015');
  const cells=Array.from(doc.querySelectorAll('tr')[1].cells,cell=>cell.textContent);
  expect(cells).toEqual(['1','Работник','','','Ознакомлен','','2026-12-01']);
  expect(buildTBContentDoc({companyId:2},{companyRequisites:{companyId:3,fullName:'CHUZHAYA'}})).not.toContain('CHUZHAYA');
});
