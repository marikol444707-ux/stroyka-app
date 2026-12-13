import {render,screen} from '@testing-library/react';
import WorkerProjectChat from './WorkerProjectChat';

test.each(['мастер','бригадир'])('автозагрузка своего объекта для роли %s',async role=>{
  const before=global.fetch;
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>[{id:3,authorName:'User',text:'Сообщение'}]});
  try{
    render(<WorkerProjectChat API="/api" user={{role,id:1}} companyId={2} projects={[{name:'Own',companyId:2,id:4},{name:'Hidden',companyId:3,id:5}]} C={{}}/>);
    expect(await screen.findByText('Сообщение')).toBeInTheDocument();
    expect(screen.queryByText('Hidden')).toBeNull();
    expect(global.fetch.mock.calls[0][0]).toBe('/api/project-chat/Own');
  }finally{global.fetch=before;}
});
