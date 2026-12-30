import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ProjectChecklistsTab from './ProjectChecklistsTab';

const checklist = { id: 7, projectId: 1, companyId: 2, projectName: 'Объект', name: 'Отделка' };
const props = {
  C: {}, project: { id: 1, companyId: 2, name: 'Объект' },
  isProrab: () => false, Plus: () => null, ChevronDown: () => null, ChevronUp: () => null,
  checklistItems: {}, newChecklistItem: '',
};

test.each([[0, 8], [1, 8], [8, 8], [0, 0]])('collapsed checklist shows %s/%s without loading rows', (checkedCount, itemCount) => {
  const load = jest.fn();
  render(<ProjectChecklistsTab {...props} loadChecklistItems={load}
    checklists={[{ ...checklist, itemCount, checkedCount }]}/>);
  expect(screen.getByText(checkedCount + '/' + itemCount + ' выполнено')).toBeInTheDocument();
  expect(load).not.toHaveBeenCalled();
});

test('a missing summary is distinct from an empty list and the previous API still works after opening', () => {
  const load = jest.fn();
  const select = jest.fn();
  const view = <ProjectChecklistsTab {...props} checklists={[checklist]}
    setSelectedChecklist={select} loadChecklistItems={load}/>;
  const { rerender } = render(view);
  expect(screen.queryByText('0/0 выполнено')).toBeNull();
  fireEvent.click(screen.getByText('Отделка'));
  expect(select).toHaveBeenCalledWith(7);
  expect(load).toHaveBeenCalledWith(7);
  rerender(React.cloneElement(view, { checklistItems: { 7: [{ id: 1, checked: true }] } }));
  expect(screen.getByText('1/1 выполнено')).toBeInTheDocument();
});

test('a refreshed summary supersedes cached rows and excludes namesakes', () => {
  const current = { ...checklist, itemCount: 8, checkedCount: 2 };
  render(<ProjectChecklistsTab {...props} checklistItems={{ 7: [{ id: 1, checked: false }] }}
    checklists={[current, { ...current, id: 8, companyId: 3, name: 'Иная компания' },
      { ...current, id: 9, projectId: 4, name: 'Иной объект' }]}/>);
  expect(screen.getByText('2/8 выполнено')).toBeInTheDocument();
  expect(screen.queryByText(/Иная компания|Иной объект/)).toBeNull();
});

test('failed detail reads retain the summary and allow retry without adding to an unknown list', () => {
  const load = jest.fn();
  render(<ProjectChecklistsTab {...props} selectedChecklist={7} loadChecklistItems={load}
    checklistItems={{ 7: null }} checklists={[{ ...checklist, itemCount: 8, checkedCount: 1 }]}/>);
  expect(screen.getByRole('button', { name: /Отделка.*1\/8 выполнено/ })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryByRole('button', { name: 'Добавить' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(load).toHaveBeenCalledWith(7);
});
