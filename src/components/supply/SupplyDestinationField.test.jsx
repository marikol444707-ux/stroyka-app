import React from 'react';
import {render, screen, fireEvent} from '@testing-library/react';
import '@testing-library/jest-dom';
import SupplyDestinationField, {destinationLabel} from './SupplyDestinationField';

test.each(['директор','зам_директора','главный_инженер','снабженец'])('%s can select the physical warehouse', role => {
  const change=jest.fn();
  render(<SupplyDestinationField project="Объект А" role={role} onChange={change}/>);
  const select=screen.getByRole('combobox',{name:'Куда доставить'});
  expect(select).toHaveValue('object');
  fireEvent.change(select,{target:{value:'main'}});
  expect(change).toHaveBeenCalledWith('main');
});
test.each(['мастер','прораб','кладовщик','бухгалтер','поставщик'])('%s sees the target but has no selector',role=>{
  render(<SupplyDestinationField project="Объект А" role={role} value="main" onChange={jest.fn()}/>);
  expect(screen.getByText('Куда доставить: Основной склад')).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
});
test('legacy stock-only request does not get a fabricated object',()=>{
  expect(destinationLabel('Основной склад')).toBe('Основной склад');
  render(<SupplyDestinationField project="Основной склад" role="директор" onChange={jest.fn()}/>);
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
});
