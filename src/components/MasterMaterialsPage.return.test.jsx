import MasterCabinetPage from './MasterCabinetPage';
import {fireEvent, render, screen} from '@testing-library/react';
import MasterMaterialsPage from './MasterMaterialsPage';

const balance={id:'a',name:'Кабель',project:'Школа',quantity:5,received:5,unit:'м',used:0};
const owner={companyId:2,projectId:11};
function page(action, transfers, selectedCompanyId=2) {
  return <MasterMaterialsPage C={{}} user={{id:8}} companyContext={{selectedCompanyId}}
    myMaterialBalances={[{...balance,transfers}]} myPendingMaterialTransfers={[]} myTools={[]}
    toNum={Number} fmtMeasure={String} returnMaterialToProject={action}/>;
}

test('return uses signed handover identity and clears an open draft on company switch',async()=>{
  const action=jest.fn().mockResolvedValue({...owner,available:5,sources:[],returned:'0'});
  const view=render(page(action,[owner]));
  fireEvent.click(screen.getByText('Вернуть остаток на склад'));
  fireEvent.change(await screen.findByPlaceholderText('0'),{target:{value:'2'}});
  expect(action).toHaveBeenCalledWith(expect.objectContaining(owner),{previewOnly:true});
  view.rerender(page(action,[{companyId:3,projectId:12}],3));
  expect(screen.queryByPlaceholderText('0')).toBeNull();
  expect(action).toHaveBeenCalledTimes(1);
});

test.each([{companyId:3,projectId:11},{companyId:2,projectId:12}])(
  'mixed handover owners cannot be returned as one row %j',other=>{
    render(page(jest.fn(),[owner,other]));
    expect(screen.queryByText('Вернуть остаток на склад')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('компанию и объект');
  });

test('the master cabinet finds renamed recipients by account and ignores namesakes and cancelled handovers',()=>{
  const personalMaterialRowsForProject=jest.fn(()=>[]);
  render(<MasterCabinetPage API="/api" activePage="materials" C={{}} ROLE_LABELS={{}}
    user={{id:8,name:'Иван',role:'мастер'}} companyContext={{selectedCompanyId:2}}
    projects={[]} estimatesList={[]} piecework={[]} workJournal={[]} pricelistItems={[]}
    contracts={[]} brigadeContracts={[]} interimActs={[]} rooms={[]} tools={[]}
    notifications={[]} selectedWorks={{}} personalMaterialRowsForProject={personalMaterialRowsForProject}
    materialTransfers={[
      {projectName:'Школа',companyId:2,toPerson:'Прежнее имя',toUserId:8,signed:true},
      {projectName:'Школа',companyId:2,toPerson:'Прежнее имя',toUserId:8,signed:false},
      {projectName:'Склад',companyId:2,toPerson:'Иван',toUserId:9,signed:false},
      {projectName:'Лицей',companyId:3,toPerson:'Иван',toUserId:8,signed:false},
      {projectName:'Парк',companyId:2,toPerson:'Иван',toUserId:8,status:'Аннулирована'},
      {projectName:'Офис',companyId:2,toPerson:'Иван',signed:true},
    ]}/>);
  expect([...new Set(personalMaterialRowsForProject.mock.calls.map(args=>args[0]))]).toEqual(['Школа','Офис']);
  expect(screen.getByText(/Не подтверждено/).parentElement).toHaveTextContent('1');
});
