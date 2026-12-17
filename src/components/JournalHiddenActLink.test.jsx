import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ProjectWorkJournalEditModal from './ProjectWorkJournalEditModal';
import { actStatusForJournalWork } from '../utils/hiddenActUtils';

const work = { id: 11, project: 'Школа', description: 'Стяжка', hiddenWork: true, roomName: '101' };
const other = { id: 7, projectName: 'Школа', workName: 'Стяжка', workJournalId: 12, status: 'Подписан' };
const own = { ...other, id: 8, workJournalId: '11', status: 'Черновик' };

test('journal and print use the exact row even when two rooms share the same work', () => {
  const acts = [other, own];
  const open = jest.fn();
  render(<ProjectWorkJournalEditModal journal={work} hiddenActs={acts}
    setEditingJournal={jest.fn()} setEditingAct={open} C={{}} fmtMeasure={() => "2 м"} fileSrc={v => v} />);
  fireEvent.click(screen.getByRole('button', {name: /АОСР \/ печать/}));
  expect(open).toHaveBeenCalledWith(own);
  expect(actStatusForJournalWork(work, acts)).toMatchObject({status: 'draft', act: own});
  expect(actStatusForJournalWork({...work, id: 12}, acts)).toMatchObject({status: 'signed', act: other});
});

test('no guess from names, missing links, ambiguous links or a conflicting project', () => {
  for (const acts of [[other], [{...own, workJournalId: null}], [own, {...own, id: 9}],
    [{...own, projectName: 'Лицей'}]]) {
    expect(actStatusForJournalWork(work, acts).status).toBe('none');
  }
  expect(actStatusForJournalWork({...work, id: null}, [own]).status).toBe('none');
  expect(actStatusForJournalWork({...work, hiddenWork: false}, [own])).toBeNull();
});
