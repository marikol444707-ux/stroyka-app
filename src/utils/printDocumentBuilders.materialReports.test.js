import { buildM8DocContent, buildM29DocContent } from './printDocumentBuilders';

const row = {name:'Краска',unit:'кг',limit:10,plan:10,issued:7,accepted:5,pending:2,fact:4,historical:0};

test.each([
  ['M-8', () => buildM8DocContent({projectName:'Лицей',rows:[row]}, {companyName:'ООО Компания'})],
  ['M-29', () => buildM29DocContent({projectName:'Лицей',rows:[row]}, {companyName:'ООО Компания'})],
])('%s clearly separates draft and material responsibility states', (_name, build) => {
  const html = build();
  expect(html).toContain('Черновик — не подписан');
  expect(html).toContain('Отпущено со склада');
  expect(html).toContain('Подтверждено мастером');
  expect(html).toContain('Ожидает подписи');
  expect(html).toContain('Настройки → Документы');
});

test.each([
  ['M-8', () => buildM8DocContent({projectName:'<script>object</script>',masterName:'<b>master</b>',rows:[row]}, {companyName:'<i>company</i>'})],
  ['M-29', () => buildM29DocContent({projectName:'<script>object</script>',rows:[row]}, {companyName:'<i>company</i>'})],
])('%s escapes party and project names in printable HTML', (_name, build) => {
  const html = build();
  expect(html).not.toContain('<script>object</script>');
  expect(html).not.toContain('<i>company</i>');
  expect(html).toContain('&lt;script&gt;object&lt;/script&gt;');
  expect(html).toContain('&lt;i&gt;company&lt;/i&gt;');
});

test('M-8 prints issue dates and quantities but leaves unregistered limits, returns and signatures blank', () => {
  const operations = [
    {id:1,date:'2026-10-01',warehouse:'Склад А',receiver:'Мастер <А>',receiverId:7,quantity:5,signed:true},
    {id:2,date:'2026-10-02',warehouse:'Склад А',receiver:'Мастер <А>',receiverId:7,quantity:2,signed:false},
    {id:3,date:'2026-10-02',warehouse:'Склад Б',receiver:'Мастер Б',receiverId:8,quantity:3,signed:true},
  ];
  const html=buildM8DocContent({projectName:'Лицей',periodFrom:'2026-10-01',periodTo:'2026-10-31',
    rows:[{...row,limit:10,hasPlan:true,issued:10,operations}]},
    {companyRequisites:{okpo:'00123456',fullName:'ООО Компания'}});
  const doc = new DOMParser().parseFromString(html,'text/html');
  const rows = [...doc.querySelectorAll('tbody tr')].map(tr=>Array.from(tr.cells,cell=>cell.textContent));
  expect(html.match(/0315005/g)).toHaveLength(2);
  expect(html).toContain('00123456');
  expect(html).toContain('<b>Лимит __________</b>　 Сметный объём всего объекта — 10');
  expect(html).toContain('Мастер &lt;А&gt;');
  expect(html).toContain('Всего отпущено с учётом возврата __________');
  expect(rows[0]).toEqual(['01.10.2026 · № 1','5','','Склад А / Мастер <А>','Подтверждена','']);
  expect(rows[1]).toEqual(['02.10.2026 · № 2','2','','Склад А / Мастер <А>','Ожидает подписи','']);
  expect(rows[2]).toEqual(['','','','']);
  expect(rows[4]).toEqual(['02.10.2026 · № 3','3','','Склад Б / Мастер Б','Подтверждена','']);
});

test('M-8 with no confirmed plan or quantity does not invent a zero limit or remaining quantity', () => {
  const html=buildM8DocContent({rows:[{name:'Кабель',unit:'м',limit:0,hasPlan:false,incomplete:true}]});
  expect(html).toContain('Сметный объём всего объекта — ____________');
  expect(html).toContain('итог не рассчитан');
  expect(html).not.toMatch(/NaN|undefined|<b>Лимит 0/);
  expect(buildM8DocContent()).toContain('Бланк для заполнения');
});
