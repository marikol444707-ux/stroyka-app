import {workerPriceItems, pricelistAssignments} from './pricelistAssignments';

test('commercial work uses only own assigned contract lines without customer prices', () => {
  const p = {name:'Объект', companyId:3, pricelistId:null};
  const a = {id:1, projectName:p.name, companyId:3, workPackage:'Прайс', name:'Монтаж', unit:'шт',priceBrigade:120.6,priceSmeta:150.75};
  const rows = [a, {...a,id:2}, {...a,id:3,companyId:7,name:'Чужая'}, {...a,id:4,projectName:'Б',name:'Другая'}];
  const items = workerPriceItems([],rows,p,3,true);
  expect(items).toEqual([{id:1,name:'Монтаж',unit:'шт',category:'По договору',price:120.6}]);
  expect(pricelistAssignments(rows,p,items[0],3).map(r=>r.id)).toEqual([1,2]);
  expect(workerPriceItems([],rows,p,7,true)).toEqual([]);
  expect(workerPriceItems([],rows,p,3,false)).toEqual([]);
});
