import React from 'react';
import {render,fireEvent,screen,waitFor} from '@testing-library/react';
import RestoreProject from './RestoreProject';

const fetchBefore=global.fetch;
afterEach(()=>{global.fetch=fetchBefore;});

test('restoring requires a separate confirmation for the archived version',async()=>{
  const onRestored=jest.fn();
  global.fetch=jest.fn()
    .mockResolvedValueOnce({ok:false,json:async()=>({detail:'Обновите список'})})
    .mockResolvedValueOnce({ok:true,json:async()=>({ok:true})});
  render(<RestoreProject companyId={2} project={{id:21,name:'Лицей',archivedAt:'2026-01-01'}} onRestored={onRestored}/>);
  const click=name=>fireEvent.click(screen.getByRole('button',{name}));
  click('Вернуть в работу');
  expect(screen.getByText(/Лицей/)).toBeInTheDocument();
  click('Отмена');
  expect(global.fetch).not.toHaveBeenCalled();
  click('Вернуть в работу');
  click('Да, вернуть в работу');
  expect(await screen.findByRole('alert')).toHaveTextContent('Обновите список');
  expect(onRestored).not.toHaveBeenCalled();
  click('Да, вернуть в работу');
  await waitFor(()=>expect(onRestored).toHaveBeenCalledTimes(1));
  const [path,options]=global.fetch.mock.calls[1];
  expect(path).toMatch(/projects\/21\/restore$/);
  expect(JSON.parse(options.body)).toEqual({name:'Лицей',companyId:2,archivedAt:'2026-01-01',confirmed:true});
});
