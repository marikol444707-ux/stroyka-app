import {applyConfirmedEstimateStatuses} from './estimateSaveClient';

test('переименование и архивирование сохраняют строки и новую ревизию', () => {
  const list = [{id: 7, revision: 1, name: 'Смета', sections: [{items: []}]}];
  const change = {id: 7, previousRevision: 1, revision: 2, name: 'Редакция', status: 'Архив'};
  expect(applyConfirmedEstimateStatuses(list, list, [change])).toEqual([
    {...list[0], revision: 2, name: 'Редакция', status: 'Архив'}
  ]);
});

test('progress saves send only identity, completed amount and comment, never UI-derived or monetary fields',async()=>{
 const {persistEstimateAction}=require('./estimatePersistenceActions');
 const {normalizeEstimateRecord}=require('../../utils/estimateUtils');
 const est=normalizeEstimateRecord({id:1,revision:3,name:'QA',sections:[{items:[
   {name:'Работа',itemType:'work',quantity:4,priceWork:2.01,doneQuantity:'2',comment:'готово',estimateItemKey:'q'}]}]});
 const fetchFn=jest.fn(async()=>({ok:true,json:async()=>({revision:4})}));
 const review=jest.fn();
 await persistEstimateAction({est,API:'/api',progressOnly:true,fetchFn,beginEstimateSave:()=>({isCurrent:()=>true,finish:jest.fn()}),
    queueEstimateNormReviewTask:review,queueEstimateQualityReviewTask:review});
 expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual({
   progressOnly:true,expectedRevision:3,sections:[{items:[{estimateItemKey:'q',doneQuantity:'2',comment:'готово'}]}]});
 expect(review).not.toHaveBeenCalled();
});
