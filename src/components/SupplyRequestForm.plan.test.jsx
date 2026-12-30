import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import SupplyRequestForm from './SupplyRequestForm';

jest.mock('../features/supply/SupplyTemplates', () => () => null);
jest.mock('../features/supply/useMaterialOptions', () => () => ({
  rows:[{materialName:'Грунтовка',workPackage:'Отделка',unit:'кг',planQuantity:12,available:0}],
}));

test('master can use the material package even when only the header package is preselected', () => {
  const setDraft = jest.fn();
  render(<SupplyRequestForm role="мастер" C={{}} UNITS={['кг']} projects={[]} priceHints={{}}
    getProjectWorkPackageOptions={()=>['Фасад']} renderSupplyPlanningHint={()=>null}
    setNewSupplyReq={setDraft}
    newSupplyReq={{project:'Школа',items:[{materialName:'',workPackage:'Фасад',unit:'кг',quantity:1}]}}/>);
  expect(screen.getByRole('option', {name:'Отделка'})).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText('Материал *'), {target:{value:'Грунтовка'}});
  expect(setDraft.mock.calls[0][0].items[0].workPackage).toBe('Отделка');
});

test('draft amounts are compared with the summed plan in the same units and package', () => {
  const line = {materialName:'Грунтовка',workPackage:'Отделка',unit:'кг',quantity:7};
  render(<SupplyRequestForm role="прораб" C={{}} UNITS={['кг','л']} projects={[]} priceHints={{}}
    getProjectWorkPackageOptions={()=>['Отделка','Фасад']} renderSupplyPlanningHint={()=>null}
    newSupplyReq={{project:'Школа',items:[line,{...line,quantity:6},{...line,unit:'л'},{...line,workPackage:'Фасад'}]}}/>);
  expect(screen.getAllByText(/По смете 12 кг/)).toHaveLength(3);
  expect(screen.getAllByText(/В заявке сверх сметы 1 кг/)).toHaveLength(2);
});
