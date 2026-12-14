import {render,screen} from '@testing-library/react';
import ProjectOverviewTab from './ProjectOverviewTab';

test('project waits for estimates before showing finance or generating a summary',()=>{
 const ctx={C:{},user:{role:'директор'},isFinanceRole:true,estimatesPage:{loading:true},brigadeContracts:[]};
 render(<ProjectOverviewTab ctx={ctx} project={{id:5,companyId:3,name:'QA'}}/>);
 expect(screen.getByRole('status')).toHaveTextContent(/смет/);
 expect(screen.queryByText(/0,00 ₽/)).toBeNull();
});
