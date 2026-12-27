import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import ProjectWorkJournalEditModal from './ProjectWorkJournalEditModal';

jest.mock('./PhotoAttachmentField',()=>()=>null);
jest.mock('../api',()=>({API:'/api'}));

const original=global.fetch;
afterEach(()=>{global.fetch=original;});

function Form({update}) {
  const [journal,setEditingJournal]=React.useState({id:9,project:'Школа'});
  return <ProjectWorkJournalEditModal journal={journal} setEditingJournal={setEditingJournal}
    setWorkJournal={update} fmtMeasure={()=>''} C={{}}/>;
}

test('отмена предпросмотра сохраняет исходный список без PUT',async()=>{
  const update=jest.fn();
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({normatives:'Черновик'})}));
  render(<Form update={update}/>);
  fireEvent.click(screen.getByText(/Заполнить через AI/));
  expect(await screen.findByDisplayValue('Черновик')).toBeVisible();
  fireEvent.click(screen.getByText('Отмена'));
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch).toHaveBeenCalledWith('/api/work-journal/9/ai-prefill?preview=true',{method:'POST'});
  expect(update).not.toHaveBeenCalled();
});

test('поздний ответ не открывает отменённую запись',async()=>{
  let finish;
  const update=jest.fn();
  global.fetch=jest.fn(()=>new Promise(resolve=>{finish=resolve;}));
  render(<Form update={update}/>);
  fireEvent.click(screen.getByText(/Заполнить через AI/));
  fireEvent.click(screen.getByText('Отмена'));
  await act(async()=>{finish({ok:true,json:async()=>({normatives:'Черновик'})});});
  expect(screen.queryByText('Отмена')).toBeNull();
  expect(update).not.toHaveBeenCalled();
});
