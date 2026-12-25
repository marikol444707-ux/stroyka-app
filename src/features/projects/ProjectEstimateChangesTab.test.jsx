import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import ProjectEstimateChangesTab from './ProjectEstimateChangesTab';

test.each(['прораб','главный_инженер'])('список изменений и согласование по объекту для роли %s', role => {
  const status = 'Ожидает согласования';
  const ctx = {
    approveUnexpectedWork: jest.fn(), user:{role}, isLeadership: () => false, activeProjectTab:'Изменения к смете', C:{},
    Plus: () => null, Check: () => null, X: () => null, fmtMeasure:String,
    isApprovedEstimateChangeStatus: () => false, includableEstimateChanges: () => [],
    estimateReconciliationsForProject: () => [], ESTIMATE_CHANGE_VISIBLE_STATUSES:[status],
    unexpectedWorksList: [{id:1, price:20, projectName:'Участок', description:'Тестовая работа', status},
      {id:2, projectName:'Секция', description:'Посторонняя работа', status}],
  };
  render(<ProjectEstimateChangesTab project={{name:'Участок'}} ctx={ctx}/>);
  expect(screen.getByText(/Тестовая работа/)).toBeInTheDocument();
  expect(screen.queryByText(/Посторонняя работа/)).toBeNull();
  expect(screen.queryByPlaceholderText('Цена ₽')).toBeNull();
  if (role === "прораб") expect(screen.queryByText(/20.*₽/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:/Подтвердить на объекте/}));
  expect(ctx.approveUnexpectedWork).toHaveBeenCalledWith(ctx.unexpectedWorksList[0], undefined, role);
});

test('аннулирование соглашения с причиной доступно директору, затем обновляется версия', async () => {
  const status = 'Утверждено отдельной допработой';
  const project = {name: 'Участок', id: 14, companyId: 2};
  const work = {projectName: project.name, projectId: 14, companyId: 2, status, price: 15.11, total: 15.11};
  const ctx = {
    API: '', user:{role:'директор'}, isLeadership:true, activeProjectTab:'Изменения к смете',
    C:{}, Plus: () => null, Eye: () => null, FileText: () => null, fmtMeasure:String,
    isApprovedEstimateChangeStatus: s=>s===status, includableEstimateChanges: () => [],
    estimateReconciliationsForProject: () => [], ESTIMATE_CHANGE_VISIBLE_STATUSES:[status],
    refreshData:jest.fn(), unexpectedWorksList: [
      {...work, id: 13, agreementNumber: 2, price:0, total:0}, {...work, id: 16, agreementNumber: 3},
      {...work, id: 18, agreementNumber: 4, companyId: 3, projectId: 60},
    ],
  };
  const prevFetch = global.fetch;
  const prompt = jest.spyOn(window, 'prompt').mockReturnValue('  Повторное внесение  ');
  global.fetch = jest.fn().mockResolvedValue({ok:true});
  try {
    const {rerender} = render(<ProjectEstimateChangesTab ctx={ctx} project={project}/>);
    expect(screen.getByRole('alert')).toHaveTextContent('Допработа № 13');
    expect(screen.getAllByTitle('Печать доп.соглашения')).toHaveLength(1);
    expect(screen.getByText(/согласованная смета v1.0|текущая согласованная смета не определена/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', {name:/Аннулировать/})[0]);
    await waitFor(()=>expect(ctx.refreshData).toHaveBeenCalledTimes(1));
    expect(global.fetch.mock.calls[0][0]).toBe('/unexpected-works/13');
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({
      status:'Аннулировано', reason:'Повторное внесение',
    });
    rerender(<ProjectEstimateChangesTab ctx={{...ctx, user:{role:'прораб'}, unexpectedWorksList:ctx.unexpectedWorksList.slice(1)}} project={project}/>);
    expect(screen.getByText(/согласованная смета v1.0|текущая согласованная смета не определена/)).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:/Аннулировать/})).toBeNull();
  } finally {
    prompt.mockRestore();
    global.fetch = prevFetch;
  }
});

test('две текущие сметы разных пакетов остаются видимыми без допработ', () => {
  const estimates = [
    {id: 21, name: 'Смета каркаса', version: '1.2', workPackage: 'Каркас', status: 'Активная'},
    {id: 22, name: 'Смета отделки', version: '2.0', workPackage: 'Отделка', status: 'Активная'},
  ];
  const ctx = {
    user:{role:'директор'}, isLeadership:true, activeProjectTab:'Изменения к смете', C:{},
    Plus: () => null, fmtMeasure:String, isApprovedEstimateChangeStatus: () => false,
    includableEstimateChanges: () => [], estimateReconciliationsForProject: () => [],
    ESTIMATE_CHANGE_VISIBLE_STATUSES:[], unexpectedWorksList: [],
    activeEstimatesForProject: () => estimates,
    estimatePackage: estimate => estimate.workPackage,
  };
  render(<ProjectEstimateChangesTab project={{name:'Участок'}} ctx={ctx}/>);
  expect(screen.getByText(/текущие согласованные сметы по пакетам/)).toBeInTheDocument();
  expect(screen.getByText(/Смета каркаса · Каркас · v1.2; Смета отделки · Отделка · v2.0/)).toBeInTheDocument();
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
