import {render,screen} from '@testing-library/react';
import DashboardDirectorAiPanel from './DashboardDirectorAiPanel';
test('director sees readable source labels without model commands',()=>{
  render(<DashboardDirectorAiPanel isLeadership canUseDirectorAgent
    directorAgentAnswer="Подписано 2 акта" directorAgentSteps={['estimates','ai_tasks','projects','unknown_tag'].map(tool=>({tool}))}/>);
  expect(screen.getByText('Подписано 2 акта')).toBeInTheDocument();
  expect(screen.getByText('Сметы')).toBeInTheDocument();
  expect(screen.queryByText(/^(estimates|ai_tasks|projects|unknown_tag)$/)).toBeNull();
});
