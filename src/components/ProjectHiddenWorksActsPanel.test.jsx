import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import ProjectHiddenWorksActsPanel from './ProjectHiddenWorksActsPanel';

const row={id:7,companyId:2,projectId:4,status:'Подтверждено',quantity:2,unit:'м',description:'Линия',roomName:'Зал 101',customerTotal:199.99};
const props={projectName:'Участок',projectId:4,companyId:2,userRole:'прораб',C:{},workJournal:[
  row,{...row,id:8,companyId:3},{...row,id:9,projectId:6},{...row,id:10,status:'На проверке'},
  {...row,id:11}],hiddenActs:[{workJournalId:11,projectName:'Участок',id:3}]};
test('manual act sends one assigned journal identity and opens the saved draft',async()=>{
  const old=global.fetch;
  const draft={id:21,projectName:'Участок',workJournalId:7,workName:'Линия',status:'Черновик'};
  global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>({id:21})})
    .mockResolvedValueOnce({ok:true,json:async()=>[draft]});
  const edit=jest.fn();
  try {
    const {container}=render(<ProjectHiddenWorksActsPanel {...props} setEditingAct={edit} setHiddenActs={jest.fn()}/>);
    const select=screen.getByLabelText('Подтверждённая работа для АОСР');
    expect([...select.options].map(o=>o.value)).toEqual(['','7']);
    expect(select.options[1].textContent).toContain('Зал 101');
    expect(container.textContent).not.toContain('199');
    fireEvent.change(select,{target:{value:'7'}});
    fireEvent.click(screen.getByRole('button',{name:'Создать АОСР'}));
    await waitFor(()=>expect(edit).toHaveBeenCalledWith(draft));
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({projectId:4,workJournalId:7});
  } finally {global.fetch=old;}
});
test.each(['директор', 'прораб'])('%s видит календарные даты в выборе ЖПР, списке и карточке АОСР', userRole => {
  const Editor = require('./ProjectHiddenWorksActEditModal').default;
  const act = {id:3, projectName:'Участок', workJournalId:11, workName:'Линия', workDate:'2028-02-29'};
  const edit = jest.fn();
  render(<>
    <ProjectHiddenWorksActsPanel {...props} userRole={userRole} setEditingAct={edit}
      workJournal={[{...row, date:'2026-12-30'}]} hiddenActs={[act]}/>
    <Editor act={act} C={{}}/>
  </>);
  expect(screen.getByRole('option',{name:/№7 · 30\.12\.2026/})).toHaveValue('7');
  expect(screen.getAllByText('29.02.2028')).toHaveLength(2);
  fireEvent.click(screen.getByRole('cell',{name:'29.02.2028'}));
  expect(edit).toHaveBeenCalledWith(expect.objectContaining({id:3, workDate:'2028-02-29'}));
});

test('site control cannot issue an act',()=>{
  render(<ProjectHiddenWorksActsPanel {...props} userRole="стройконтроль"/>);
  expect(screen.queryByRole('button',{name:'Создать АОСР'})).toBeNull();
});

test('the act editor omits unavailable price fields including zero placeholders',()=>{
  const Editor=require('./ProjectHiddenWorksActEditModal').default;
  const {container}=render(<Editor act={{id:11,workName:'Монтаж',quantity:2,unit:'м'}} C={{}}/>);
  expect(container.textContent).toContain('Монтаж');
  expect(container.textContent).not.toMatch(/Цена за ед\.|₽/);
});

test('editor and signature display the same four-decimal volume as the act', () => {
  const Editor = require('./ProjectHiddenWorksActEditModal').default;
  const Signature = require('./ProjectHiddenWorksActSignatureModal').default;
  const act = { id: 11, workName: 'Крепёж', quantity: 0.0001, unit: 'т' };
  render(<><Editor act={act} C={{}}/><Signature act={act} C={{}} mode="supervisor"/></>);
  expect(screen.getAllByText('0,0001 т')).toHaveLength(2);
});

test('editor distinguishes a zero placeholder from a saved amount without inferring cost', () => {
  const Editor=require('./ProjectHiddenWorksActEditModal').default;
  const act={id:11,workName:'Монтаж',quantity:2,unit:'м',pricePerUnit:0,total:0};
  const {rerender}=render(<Editor act={act} C={{}}/>);
  expect(screen.queryByText('Цена за ед.')).not.toBeInTheDocument();
  expect(screen.queryByText('0,00 ₽')).not.toBeInTheDocument();
  expect(screen.getByText(/Сверьте подтверждённую запись ЖПР/)).toBeInTheDocument();
  rerender(<Editor act={{...act,pricePerUnit:150,total:300}} C={{}}/>);
  expect(screen.getByText('Цена за ед.')).toBeInTheDocument();
  expect(screen.getByText('150,00 ₽')).toBeInTheDocument();
  expect(screen.getByText('300,00 ₽')).toBeInTheDocument();
  expect(screen.getByText(/Цена и сумма из сохранённого акта/)).toBeInTheDocument();
});

test('AI preview edits text only, not saved amounts even if a model response includes them', async () => {
  const Editor=require('./ProjectHiddenWorksActEditModal').default;
  const original=global.fetch;
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({
    conclusion:'Нормативы для комиссии',projectDocs:'КЖ',pricePerUnit:987654,total:123456,
  })});
  const initial={id:11,workName:'Монтаж',quantity:2,unit:'м',pricePerUnit:150,total:300};
  function Wrapper(){
    const [act,setAct]=React.useState(initial);
    return <Editor act={act} setEditingAct={setAct} C={{}}/>;
  }
  try{
    render(<Wrapper/>);
    fireEvent.click(screen.getByRole('button',{name:/Заполнить через AI/}));
    expect(await screen.findByDisplayValue('Нормативы для комиссии')).toBeInTheDocument();
    expect(screen.getByText('150,00 ₽')).toBeInTheDocument();
    expect(screen.getByText('300,00 ₽')).toBeInTheDocument();
    expect(screen.queryByText(/987 654|123 456/)).not.toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/ai-prefill?preview=true'),{method:'POST'});
  } finally {global.fetch=original;}
});
