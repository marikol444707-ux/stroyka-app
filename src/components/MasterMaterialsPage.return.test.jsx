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
