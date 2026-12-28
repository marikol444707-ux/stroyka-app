import {fireEvent, render, screen} from '@testing-library/react';

import ProjectWorkJournalEditModal from './ProjectWorkJournalEditModal';
import {createDocumentActions} from '../features/documents/documentActions';


jest.mock('./PhotoAttachmentField', () => function MockPhotoAttachmentField(props) {
  return (
    <div
      data-testid="work-journal-photo-field"
      data-protected-preview={String(Boolean(props.protectedPreview))}
      data-context={props.context}
    />
  );
});


it('opts only the work-journal edit photo field into protected preview', () => {
  const colors = {
    accent: '#f97316',
    bg: '#0f172a',
    bgWhite: '#ffffff',
    border: '#cbd5e1',
    danger: '#dc2626',
    success: '#16a34a',
    text: '#0f172a',
    textMuted: '#64748b',
  };
  render(
    <ProjectWorkJournalEditModal
      journal={{
        id: 11,
        project: 'Тестовый объект',
        date: '2026-07-11',
        description: 'Штукатурка стен',
        masterName: 'Мастер',
        quantity: 10,
        unit: 'м2',
        total: 1000,
        photoUrl: '/tenant-files/74/content',
      }}
      setEditingJournal={jest.fn()}
      setWorkJournal={jest.fn()}
      setEditingAct={jest.fn()}
      showPreview={jest.fn()}
      buildWorkJournalContent={jest.fn()}
      fmtMeasure={(quantity, unit) => quantity + ' ' + unit}
      C={colors}
      card={{}}
      inp={{}}
      btnB={{}}
      btnG={{}}
      btnO={{}}
    />,
  );

  expect(screen.getByTestId('work-journal-photo-field')).toHaveAttribute('data-protected-preview', 'true');
  expect(screen.getByTestId('work-journal-photo-field')).toHaveAttribute('data-context', 'work-journal');
});

it('prints the full project customer from the actual edit modal and the freshly scoped profile', () => {
  const company = {companyId: 2, role: 'директор'};
  const context = {mode: 'company', selectedCompanyId: 2, selectedCompany: company, companies: [company]};
  const profile = {companyId: 2, fullName: 'ООО Подрядчик'};
  const projects = [
    {id: 11, companyId: 3, name: 'Школа', client: 'Чужой заказчик'},
    {id: 11, companyId: 2, name: 'Школа', client: 'Настоящий заказчик'},
  ];
  const {buildWorkJournalContent} = createDocumentActions({projects, companyContext: context, user: {id: 1}});
  const journal = {id: 18, projectId: 11, companyId: 2, project: 'Старое название',
    date: '2026-07-11', description: 'Штукатурка стен', quantity: 10, unit: 'м2', total: 1000};
  const showPreview = jest.fn();
  const props = {journal, setEditingJournal: jest.fn(), setWorkJournal: jest.fn(),
    setEditingAct: jest.fn(), showPreview, buildWorkJournalContent, fmtMeasure: (q, u) => q + ' ' + u,
    C: {}, card: {}, inp: {}, btnB: {}, btnG: {}, btnO: {}};
  const view = render(<ProjectWorkJournalEditModal {...props}/>);
  fireEvent.click(screen.getByRole('button', {name: /Печать/}));
  expect(showPreview).toHaveBeenCalledWith(expect.any(Function), 'Запись журнала', journal);
  const html = showPreview.mock.calls[0][0](profile);
  expect(html).toContain('<span>Заказчик:</span><b>Настоящий заказчик</b>');
  expect(html).not.toContain('Чужой заказчик');

  view.rerender(<ProjectWorkJournalEditModal {...props} journal={{...journal, project_id: 12}}/>);
  fireEvent.click(screen.getByRole('button', {name: /Печать/}));
  expect(() => showPreview.mock.calls[1][0](profile)).toThrow();
});
