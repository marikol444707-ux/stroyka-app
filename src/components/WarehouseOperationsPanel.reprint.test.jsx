import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {buildMovementDocContent} from '../utils/printDocumentBuilders';
import PreviewModal from './PreviewModal';
import WarehouseOperationsPanel from './WarehouseOperationsPanel';

const width = window.innerWidth;
afterEach(() => { window.innerWidth = width; });

test.each([390, 1280])('UX-07: printing a saved M-11 twice leaves a ready transfer untouched at %i px', viewport => {
  window.innerWidth = viewport;
  const applyWarehouseMovement = jest.fn();
  const setNewMovement = jest.fn();
  const onPrint = jest.fn();
  const item = {id: 1, name: 'Труба', unit: 'м', quantity: 10};
  const draft = {fromLocation: 'Основной склад', toLocation: 'Другой объект',
    selectedMaterials: [{...item, quantity: '2'}], notes: ''};
  const saved = {
    id: 42, companyId: 5, materialName: 'Кабель', fromLocation: 'Склад', toLocation: 'Секция',
    quantity: 5, unit: 'м', documentSnapshot: {
      company: {fullName: 'Тестовая компания'}, document: {date: '2026-10-02'},
      route: {from: {name: 'Склад на дату передачи'}, to: {name: 'Секция'}},
      actor: {name: 'Кладовщик смены'}, material: {name: 'Кабель ВВГ', quantity: '5', unit: 'м'},
    },
  };
  function History() {
    const [preview, setPreview] = React.useState(null);
    return <>
      <WarehouseOperationsPanel warehouseTab="move" isMobile={viewport < 700} C={{}} card={{}} inp={{}}
        projects={[{id: 2, name: 'Другой объект'}]} visibleActiveProjects={rows => rows}
        warehouseMain={[item]} materials={[]} newMovement={draft} setNewMovement={setNewMovement}
        applyWarehouseMovement={applyWarehouseMovement} warehouseMovements={[saved]} warehouseInvoices={[]}
        buildMovementDoc={buildMovementDocContent} showPreview={(content, title) => setPreview({content, title})}/>
      {preview && <PreviewModal {...preview} onClose={() => setPreview(null)} onPrint={onPrint}/>}
    </>;
  }
  render(<History/>);
  expect(Boolean(screen.queryByRole('table'))).toBe(viewport === 1280);
  for (let attempt = 1; attempt <= 2; attempt++) {
    expect(screen.getByRole('button',{name:'Переместить и распечатать'})).toBeEnabled();
    fireEvent.click(screen.getByRole('button',{name:'Открыть М-11'}));
    fireEvent.click(screen.getByRole('button',{name:'Распечатать'}));
    expect(onPrint).toHaveBeenCalledTimes(attempt);
    fireEvent.click(screen.getByRole('button',{name:'Закрыть'}));
  }
  const [[first], [second]] = onPrint.mock.calls;
  expect(second).toBe(first);
  for (const value of ['Кабель ВВГ', 'Склад на дату передачи', 'Кладовщик смены', 'Тестовая компания']) {
    expect(first).toContain(value);
  }
  expect(first).not.toMatch(/Труба|Другой объект/);
  expect(applyWarehouseMovement).not.toHaveBeenCalled();
  expect(setNewMovement).not.toHaveBeenCalled();
  expect(item.quantity).toBe(10);
  expect(draft.selectedMaterials[0].quantity).toBe('2');
});
