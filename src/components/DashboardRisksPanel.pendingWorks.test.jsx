import { fireEvent, render, screen } from '@testing-library/react';
import DashboardRisksPanel from './DashboardRisksPanel';

test('pending work warning opens the project work journal', () => {
  const setActivePage = jest.fn();
  const openProject = jest.fn();
  render(
    <DashboardRisksPanel
      risks={[{ icon: '👷', text: 'Работы ждут подтверждения: 3', severity: 'danger', page: 'projects', projectId: 14, projectTab: 'Производство работ', tabGroup: 'journals' }]}
      setActivePage={setActivePage}
      openProject={openProject}
    />
  );
  fireEvent.click(screen.getByText('Работы ждут подтверждения: 3'));
  expect(openProject).toHaveBeenCalledWith({ projectId: 14, tab: 'Производство работ', tabGroup: 'journals' });
  expect(setActivePage).toHaveBeenCalledWith('projects');
});
