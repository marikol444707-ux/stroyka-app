import {buildM2DocContent,buildMovementDocContent} from './printDocumentBuilders';
import {sanitizeDocumentHtml} from './safeHtml';

const profile={companyId:5,fullName:'ООО <Тест>',okpo:'00123456',chiefAccountant:'Орлова <О.>',accountantName:'Старое ФИО'};
const m2=companyRequisites=>buildM2DocContent({name:'<Поставщик>',companyId:5},
  [{name:'<Кабель>',unit:'м',quantity:1}],'<Объект>','<Сотрудник>','<Серия>',{companyRequisites});

test('М-2 содержит ОКПО и главбуха выбранной компании, введённый текст экранируется',()=>{
  const html=m2(profile);
  expect(html).toContain('ОКУД 0315001');
  expect(html).toContain('ОКПО 00123456');
  expect(html).toContain('Орлова &lt;О.&gt;');
  expect(html).not.toMatch(/Старое ФИО|<Тест>|<Кабель>|<Поставщик>|<Сотрудник>|<Серия>|<Объект>/);
  expect(m2({...profile,chiefAccountant:''})).not.toContain('Старое ФИО');
  expect(m2({...profile,chiefAccountant:undefined})).toContain('Старое ФИО');
  expect(m2({...profile,okpo:'123'})).toContain('ОКПО __________');
  expect(m2({...profile,companyId:4})).toContain('role="alert"');
  expect(m2({...profile,companyId:4})).not.toMatch(/Орлова|00123456/);
});

const movement={id:81,companyId:5,quantity:76,price:7788,materialName:'Текущее название',
  documentSnapshot:{company:profile,document:{movementId:81,date:'2026-10-14'},
    actor:{name:'Кладовщик',role:'кладовщик'},route:{from:{name:'Склад'},to:{name:'Объект'}},
    material:{name:'Кабель <ВВГ>',unit:'м',quantity:'4.5'}}};
const printed=doc=>sanitizeDocumentHtml(buildMovementDocContent(doc,[doc],{companyRequisites:{okpo:'99887766'}}));

test('М-11 оставляет пустыми неизвестные данные и не подменяет их текущими',()=>{
  const html=printed(movement);
  expect(html).toContain('ТРЕБОВАНИЕ-НАКЛАДНАЯ № 81');
  expect(html).toContain('ОКУД 0315006');
  expect(html).toContain('ОКПО 00123456');
  for(const name of ['Затребовано','Отпущено','Цена, руб.','Сумма без НДС','Отпустил','Получил']) expect(html).toContain(name);
  expect(html).toContain('Кабель &lt;ВВГ&gt;');
  expect(html).toContain('4.5');
  expect(html).not.toMatch(/Текущее название|7788|99887766|0,00|>76</);
});

test('М-11 раздельно печатает зафиксированные количество, цену и сумму без НДС',()=>{
  const snap=movement.documentSnapshot;
  const html=printed({...movement,documentSnapshot:{...snap,
    material:{...snap.material,requestedQuantity:'6',unitPrice:'1.50',amountWithoutVat:'6.75'}}});
  for(const value of ['6','4.5','1,50','6,75']) expect(html).toContain('>'+value+'</td>');
});

test('М-11 не объединяет чужие снимки, другие маршруты или незаверенные строки',()=>{
  const snap=movement.documentSnapshot;
  for(const other of [{...snap,company:{companyId:7}},{...snap,route:{...snap.route,to:{name:'Соседний объект'}}},null]) {
    expect(buildMovementDocContent(movement,[movement,{...movement,documentSnapshot:other}])).toContain('role="alert"');
  }
});
