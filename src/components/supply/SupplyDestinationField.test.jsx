import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import SupplyDestinationField from './SupplyDestinationField';
import {deliveryWarehouse, destinationLabel} from '../../utils/deliveryWarehouse';

test('authorized supply officer can choose the main warehouse', () => {
  const onChange = jest.fn();
  render(<SupplyDestinationField project="Школа №1" role="снабженец" value={null} onChange={onChange} />);
  const select = screen.getByLabelText('Куда доставить');
  expect(select).toHaveValue('object');
  fireEvent.change(select, {target: {value: 'main'}});
  expect(onChange).toHaveBeenCalledWith('main');
});

test('foreman sees the destination and cannot change it', () => {
  render(<SupplyDestinationField project="Школа №1" role="прораб" value="main" onChange={jest.fn()} />);
  expect(screen.getByText('Куда доставить: Основной склад')).toBeInTheDocument();
  expect(screen.queryByLabelText('Куда доставить')).not.toBeInTheDocument();
});

test('legacy request without a stored destination stays on the object warehouse', () => {
  expect(destinationLabel('Объект 3', null)).toBe('Склад объекта «Объект 3»');
  expect(deliveryWarehouse('Объект 3', null)).toEqual(expect.objectContaining({
    target: 'object', location: 'Объект 3', main: false,
  }));
  expect(deliveryWarehouse('Объект 3', 'main').location).toBe('Основной склад');
});
