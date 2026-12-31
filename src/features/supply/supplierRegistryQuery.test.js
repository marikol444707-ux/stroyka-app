import { registryRows, filterRegistryRows, registryCsv } from './supplierRegistryQuery';

const requests = [{id:1,companyId:2,companyName:'Альфа',project:'Лицей',itemsJson:'[{"name":"Кабель ёлка"}]'}, {id:2,companyId:3,companyName:'Бета',materialName:'Труба'}];
const offers = [{requestId:1,status:'Получено'},{requestId:1,status:'Отозвано'}, {requestId:2,status:'Ожидает ответа'}, {requestId:999,status:'Получено'}];
it('searches Unicode materials, object and number while intersecting customer and quote status', () => {
  const rows=registryRows(requests,offers);
  expect(rows).toHaveLength(2);
  expect(filterRegistryRows(rows,{query:'КАБЕЛЬ ЕЛКА',company:'2',status:'Получено'}).map(r=>r.id)).toEqual([1]);
  expect(filterRegistryRows(rows,{query:'лицей',status:'Отозвано'})).toHaveLength(1);
  expect(filterRegistryRows(rows,{query:'№2'}).map(r=>r.id)).toEqual([2]);
  expect(filterRegistryRows(rows,{company:'3',status:'Получено'})).toEqual([]);
});
it('keeps the explicit main warehouse destination visible to the supplier', () => {
  const rows=registryRows(
    [{id:8,companyId:2,project:'Лицей №4',deliveryWarehouseTarget:'main',materialName:'Кабель'}],
    [{requestId:8,status:'Ожидает ответа'}]
  );
  expect(rows[0].deliveryDestination).toBe('Основной склад');
  expect(registryRows([{id:9,companyId:2,project:'Лицей №4',materialName:'Кабель'}],[{requestId:9,status:'Ожидает ответа'}])[0].deliveryDestination)
    .toBe('Склад объекта «Лицей №4»');
});
it('exports only the supplied filtered set and neutralizes formulas in quoted multiline CSV cells', () => {
  const rows=registryRows([{id:7,companyName:' =HYPERLINK("x")',project:'@SUM(1;2)',materialName:'Труба;"А"\nновая'}],[{requestId:7,status:'Получено'}]);
  const csv=registryCsv(rows);
  expect(csv.startsWith('\uFEFF')).toBe(true);
  expect(csv).toContain(`"' =HYPERLINK(""x"")"`);
  expect(csv).toContain(`"'@SUM(1;2)"`);
  expect(csv).toContain('"Труба;""А""\nновая"');
  expect(registryCsv(filterRegistryRows(registryRows(requests,offers),{company:'3'}))).not.toContain('Альфа');
});
it('keeps namesake customers distinct by company id and ignores a quote from another company', () => {
  const rows=registryRows(
    [{id:1,companyId:2,companyName:'Одинаково',materialName:'Кабель'},{id:2,companyId:3,companyName:'Одинаково',materialName:'Труба'}],
    [{requestId:1,companyId:2,status:'Получено'},{requestId:2,companyId:3,status:'Получено'},{requestId:1,companyId:3,status:'Отозвано'}]
  );
  expect(rows.map(row=>row.customerLabel)).toEqual(['Одинаково · №2','Одинаково · №3']);
  expect(rows[0].statuses).toEqual(['Получено']);
  expect(filterRegistryRows(rows,{company:'3'}).map(row=>row.id)).toEqual([2]);
});
it.each(['=1+1','+SUM(1)','-2+3','@SUM(1)','\t=1','\r=2','\n=3','  =4','＝1'])('neutralizes CSV prefix %p', value=>{
  const rows=registryRows([{id:1,materialName:value}],[{requestId:1}]);
  expect(registryCsv(rows)).toContain('"\''+value+'"');
});
