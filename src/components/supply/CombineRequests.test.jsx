import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import CombineRequests from './CombineRequests';
test('общая заявка только выбранного объекта, раздела и категории',async()=>{
  const original = global.fetch;
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({id:7})});
  try {
    const req={companyId:2,projectId:4,status:'Новая',requestedByRole:'мастер',category:'Тест',workPackage:'Раздел'};
    const refresh=jest.fn();
    render(<CombineRequests requests={[1,2,3].map(id=>({...req,id})).concat([{...req,id:4,category:'Другое'}])}
      companyId={2} refreshData={refresh} API="" />);
    for(const id of [1,2,3])fireEvent.click(screen.getByLabelText('Заявка №'+id));
    expect(screen.getByLabelText('Заявка №4')).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:/Объединить/}));
    await waitFor(()=>expect(refresh).toHaveBeenCalled());
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({companyId:2,requestIds:[1,2,3]});
  } finally {global.fetch=original;}
});
