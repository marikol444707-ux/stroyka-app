import {renderHook} from '@testing-library/react';
import {usePublicSiteCalculator} from './usePublicSiteCalculator';

const calc={type:'repair',area:100,walls:true,rooms:1};
const rate={groupKey:'repair_work',itemKey:'walls',value:'33.33',enabled:true};
test('учитывается только выбранная работа по действующей ставке',()=>{
  const {result}=renderHook(()=>usePublicSiteCalculator({calc,sitePricingRules:[rate,{...rate,itemKey:'ceiling'}]}));
  const quote=result.current.result;
  expect(quote.breakdown).toEqual([{label:'Стены',value:3333}]);
  expect(quote.min).toBe(3333);
  expect(quote.max).toBe(quote.min);
});
test('без ставки итог не придумывается',()=>{
  const {result}=renderHook(()=>usePublicSiteCalculator({calc,sitePricingRules:[{...rate,enabled:false}]}));
  expect(result.current.result.min).toBeNull();
  expect(result.current.result.breakdown).toEqual([]);
});
