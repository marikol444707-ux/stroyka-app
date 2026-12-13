import {render, screen} from '@testing-library/react';
import ProjectEstimateChangesTab from './ProjectEstimateChangesTab';

test.each(['прораб','главный_инженер'])('список изменений и согласование по объекту для роли %s', role => {
  const status = 'Ожидает согласования';
  const ctx = {
    user:{role}, isLeadership: () => false, activeProjectTab:'Изменения к смете', C:{},
    Plus: () => null, Check: () => null, X: () => null, fmtMeasure:String,
    isApprovedEstimateChangeStatus: () => false, includableEstimateChanges: () => [],
    estimateReconciliationsForProject: () => [], ESTIMATE_CHANGE_VISIBLE_STATUSES:[status],
    unexpectedWorksList: [{id:1, projectName:'Участок', description:'Тестовая работа', status},
      {id:2, projectName:'Секция', description:'Посторонняя работа', status}],
  };
  render(<ProjectEstimateChangesTab project={{name:'Участок'}} ctx={ctx}/>);
  expect(screen.getByText(/Тестовая работа/)).toBeInTheDocument();
  expect(screen.queryByText(/Посторонняя работа/)).toBeNull();
  expect(screen.getByRole('button',{name:/Утвердить/})).toBeInTheDocument();
});
