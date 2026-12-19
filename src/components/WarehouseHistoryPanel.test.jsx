import { incoming } from './WarehouseHistoryPanel';

test('supplies and returns are incoming, issue and use are separate outgoing operations', () => {
  const history = [
    {type:'приход (поставка)', sourceType:'supply_delivery'},
    {type:'расход', sourceType:'material_transfer'},
    {type:'расход (работа мастера)'},
    {type:'возврат от мастера', sourceType:'material_return_user'},
  ];
  expect(history.map(incoming)).toEqual([true,false,false,true]);
  expect(incoming({sourceType:'project_writeoff_reversal'})).toBe(true);
});
