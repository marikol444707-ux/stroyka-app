import {fireEvent,render,screen} from '@testing-library/react';
import ProjectBrigadeActPaymentPanel from './ProjectBrigadeActPaymentPanel';

test('act, outstanding amount and savings agree down to kopecks',()=>{
  const showPreview=jest.fn();
  render(<ProjectBrigadeActPaymentPanel C={{}} project={{name:'Объект А'}} selectedBrigadeContract={{id:8}}
    brigadeContractItems={[{contractId:8,name:'Сборка',unit:'шт',priceBrigade:256.68,priceSmeta:427.80,doneQuantity:1}]}
    brigadePayments={[]} showFinance showPreview={showPreview}/>);
  expect(screen.getAllByText('256,68 ₽').length).toBeGreaterThanOrEqual(2);
  expect(screen.getByText(/171,12/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('Сформировать акт'));
  expect(showPreview.mock.calls[0][0]).toContain('256,68');
  expect(showPreview.mock.calls[0][0]).not.toContain('257 руб.');
});
