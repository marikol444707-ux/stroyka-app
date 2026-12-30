import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import ProjectMaterialInspectionTab from './ProjectMaterialInspectionTab';
import ProjectCableJournalTab from './ProjectCableJournalTab';
import ProjectMaterialInspectionEditModal from '../../components/ProjectMaterialInspectionEditModal';
import ProjectCableJournalEditModal from '../../components/ProjectCableJournalEditModal';

const project = {id: 11, companyId: 2, name: 'Учебный объект'};
const received = {id: 3, projectId: 11, companyId: 2, projectName: project.name,
  materialName: 'Образец', cableBrand: 'Образец', receivedAt: '2028-02-29'};
const props = {
  C: {}, card: {}, inp: {}, btnB: {}, btnG: {}, btnO: {}, Eye: () => null,
  badge: () => ({}), cableTypeOf: () => 'Кабель', toNum: Number,
  projectJournalDiagnostics: () => ({stockWithoutInspection: [], cableWithoutJournal: []}),
};

describe.each([
  ['Входной контроль', ProjectMaterialInspectionTab, ProjectMaterialInspectionEditModal],
  ['Кабельный журнал', ProjectCableJournalTab, ProjectCableJournalEditModal],
])('%s', (name, Tab, Editor) => {
  test('приёмка в списке и карточке показана по-русски, в редактор и печать поступает исходная дата', () => {
    const edit = jest.fn();
    const print = jest.fn();
    const rows = [received, {...received, id: 4, companyId: 3, receivedAt: '2028-03-01'}];
    const {rerender} = render(<Tab {...props} project={project} journalDiagnosticMode="all"
      cableJournal={rows} materialInspections={rows} setEditingCable={edit} setEditingInspection={edit}
      buildMaterialInspectionContent={print} buildCableJournalContent={print} showPreview={jest.fn()}/>);
    expect(screen.queryByText(/01\.03\.2028|2028-03-01/)).toBeNull();
    fireEvent.click(screen.getByRole('cell', {name: '29.02.2028'}));
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({id: 3, receivedAt: '2028-02-29'}));
    fireEvent.click(screen.getByRole('button', {name: /Печать журнала/}));
    expect(print).toHaveBeenCalledWith([received], project, '', '');
    rerender(<Editor {...props} cable={received} inspection={received}/>);
    expect(screen.getByText('29.02.2028')).toBeVisible();
  });

  test.each([
    ['', '—'],
    ['31.12.2026', '31.12.2026'],
    ['уточняется', 'уточняется'],
    ['2027-02-29', '2027-02-29'],
    ['2027-01-01T00:15:00+03:00', '01.01.2027 00:15:00+03:00'],
  ])(
    'сохраняет значение «%s» в карточке', (receivedAt, expected) => {
      const record = {...received, receivedAt};
      render(<Editor {...props} cable={record} inspection={record}/>);
      expect(screen.getByText((_, node) => node.textContent === 'Дата приёмки' + expected)).toBeVisible();
    });
});
