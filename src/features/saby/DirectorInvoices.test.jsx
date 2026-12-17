import {fireEvent,render,screen} from '@testing-library/react';
import DashboardDirectorAiPanel from '../../components/DashboardDirectorAiPanel';

const original=global.fetch;
afterEach(()=>{global.fetch=original;});
const projects=[{companyId:2,id:15,name:'Лицей'},{companyId:3,id:5,name:'Чужая школа'},
  {companyId:2,id:6,name:'Старый объект',archived:true},{id:7,name:'Без компании'}];
const props={projects,isLeadership:true,canUseDirectorAgent:true,sabyCompanyId:2};
const reply=(id,result)=>({ok:true,json:async()=>({jsonrpc:'2.0',id,result})});
const session=()=>jest.fn()
  .mockResolvedValueOnce(reply(1,{protocolVersion:'2025-11-25',capabilities:{tools:{}}}))
  .mockResolvedValueOnce({status:202});
const choose=()=>fireEvent.change(screen.getByLabelText('Объект для проверки'),{target:{value:'15'}});

test('director uses two MCP tools with a fixed project and no supplier text sent to the model',async()=>{
  const ask=jest.fn();
  global.fetch=session().mockResolvedValueOnce(reply(2,{structuredContent:{
    rows:[{id:34,number:'999',party:'Поставщик',doc_date:'16.12.2026'}]}}))
    .mockResolvedValueOnce(reply(3,{structuredContent:{basis:'net',balanced:true,currency:'643',lines:[],receipts:[],
      number:'999',party:'Поставщик',over:'0.00',compared:0}}));
  const {rerender}=render(<DashboardDirectorAiPanel {...props} askDirectorAgent={ask} directorAgentQuestion="Сверь УПД со сметой"/>);
  fireEvent.click(screen.getByText('Спросить'));
  expect(screen.queryByText(/Чужая школа|Старый объект|Без компании/)).toBeNull();
  choose();
  fireEvent.change(await screen.findByLabelText('Документ из журнала'),{target:{value:'34'}});
  await screen.findByText(/Сверка №999/);
  expect(ask).not.toHaveBeenCalled();
  const requests=global.fetch.mock.calls.map(([path,options])=>{
    expect(path).toBe('/company-documents/saby/2/15/mcp');
    expect(options.headers['X-Company-Id']).toBe('2');
    return JSON.parse(options.body);
  });
  expect(requests.map(r=>r.method)).toEqual(['initialize','notifications/initialized','tools/call','tools/call']);
  expect(requests[2].params.name).toBe('list_documents');
  expect(requests[3].params).toEqual({name:'compare_invoice',arguments:{item_id:34,basis:'net'}});
  rerender(<DashboardDirectorAiPanel {...props} sabyCompanyId={null}/>);
  expect(screen.queryByText(/Поставщик/)).toBeNull();
  expect(screen.getByText(/Выберите одну компанию/)).toBeInTheDocument();
});

test('director can retry a rejected connection without stale invoice details',async()=>{
  global.fetch=jest.fn().mockResolvedValue({ok:false,json:async()=>({detail:'Доступ закрыт'})});
  render(<DashboardDirectorAiPanel {...props}/>);
  fireEvent.click(screen.getByText('Сверить УПД из СБИС'));
  choose();
  await screen.findByText(/Доступ закрыт/);
  expect(screen.queryByLabelText('Документ из журнала')).toBeNull();
  expect(screen.getByText('Обновить список')).toBeEnabled();
});
