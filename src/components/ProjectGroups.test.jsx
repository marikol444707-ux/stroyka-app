import React from 'react';
import {screen, render, fireEvent} from '@testing-library/react';
import ProjectTabsNav from './ProjectTabsNav';

test('project navigation exposes the selected group, tab and document action', () => {
  const select = jest.fn();
  render(<ProjectTabsNav C={{}} role="директор" activeProjectTab="Общее"
    setActiveProjectTab={select} setActiveTabGroup={jest.fn()} />);
  screen.getByRole('button',{name:'Объект',pressed:true});
  screen.getByRole('button',{name:'Общее',pressed:true});
  fireEvent.click(screen.getByRole('button',{name:'Документы',pressed:false}));
  expect(select).toHaveBeenCalledWith('📁 Реестр');
});
