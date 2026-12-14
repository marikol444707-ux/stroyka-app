import {render,screen} from '@testing-library/react';
import Header from './ProjectCardHeader';
import Banner from './EstimateImportValidationBanner';
import Calculation from './ProjectBrigadeCalculationTab';

test('no empty client icon on project',()=>{
  render(<Header C={{}} project={{name:'Объект',client:'  '}} badge={()=>({})} statusColors={{Планирование:[]}}/>);
  expect(screen.queryByText(/👤/)).toBeNull();
});
test.each(['прораб','сметчик'])('zero total fallback warnings for %s',role=>{
  render(<Banner C={{}} role={role} estimateIssues={[]} importValidationWarnings={[{status:'Нулевая сумма работы'}]}/>);
  expect(Boolean(screen.queryByText(/Проблемы сметы/))).toBe(role==='сметчик');
});
test('chief cannot open settlement from stale tab',()=>{
  render(<Calculation user={{role:'главный_инженер'}} project={{name:'Проект'}} brigadeContracts={[]} C={{}}/>);
  expect(screen.queryByText('Расчёт с бригадой')).toBeNull();
});
