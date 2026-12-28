import { fireEvent, render, screen } from '@testing-library/react';
import EstimateSelectedToolbar from './EstimateSelectedToolbar';

const style = {};

describe('EstimateSelectedToolbar', () => {
  it('does not show the unused estimate chat action', () => {
    render(
      <EstimateSelectedToolbar
        C={{ bg: '#fff', danger: '#c00', dangerBorder: '#c00' }}
        badge={() => style}
        btnB={style}
        btnG={style}
        btnGr={style}
        btnO={style}
        estimateKind={() => ({ label: 'Смета' })}
        estimatePackage={() => 'Общестрой'}
        estimateStatusView={() => ({ label: 'Активная' })}
        estimateTypeIcon={() => null}
        estimatesList={[]}
        hasDiff={false}
        issueCount={0}
        sameEstimateGroup={() => false}
        selectedEstimate={{ name: 'Тестовая смета', status: 'Активная' }}
        showLeadership
      />,
    );

    expect(screen.queryByRole('button', { name: 'Чат' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Назначить работы' })).toBeInTheDocument();
  });

  it('keeps primary actions visible and moves service actions into the more menu', () => {
    const onExport = jest.fn();
    const setEstimateStatusRemote = jest.fn();
    const selectedEstimate = { name: 'Тестовая смета', status: 'Активная' };
    render(
      <EstimateSelectedToolbar
        C={{ bg: '#fff', bgWhite: '#fff', border: '#ddd', text: '#111', danger: '#c00', dangerBorder: '#c00' }}
        badge={() => style}
        btnB={style}
        btnG={style}
        btnGr={style}
        btnO={style}
        estimateKind={() => ({ label: 'Смета' })}
        estimatePackage={() => 'Общестрой'}
        estimateStatusView={() => ({ label: 'Активная' })}
        estimateTypeIcon={() => null}
        estimatesList={[]}
        hasDiff
        issueCount={3}
        onAiAnalysis={jest.fn()}
        onBack={jest.fn()}
        onDetectHiddenWorks={jest.fn()}
        onExport={onExport}
        onHistory={jest.fn()}
        onNormalize={jest.fn()}
        onOpenDistribute={jest.fn()}
        onOpenWorkAssignment={jest.fn()}
        onPreview={jest.fn()}
        onCreateReconciliation={jest.fn()}
        onShowDiff={jest.fn()}
        onToggleIssuesOnly={jest.fn()}
        onToggleTemplate={jest.fn()}
        sameEstimateGroup={() => false}
        selectedEstimate={selectedEstimate}
        setEstimateStatusRemote={setEstimateStatusRemote}
        showLeadership
      />,
    );

    expect(screen.getByRole('button', {name: 'Проблемы: 3'})).toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Просмотр'})).toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Назначить работы'})).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Excel'})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Расширенное распределение'})).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: 'Ещё'}));

    expect(screen.getByRole('button', {name: 'Excel'})).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Расширенное распределение'})).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'ИИ-анализ'})).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: 'Excel'}));
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', {name: 'Excel'})).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: 'Ещё'}));
    fireEvent.click(screen.getByRole('button', {name: 'Снять согласование'}));
    expect(setEstimateStatusRemote).toHaveBeenCalledWith(selectedEstimate, 'Черновик');
    expect(screen.queryByRole('button', {name: 'Снять согласование'})).not.toBeInTheDocument();
  });

  it('lets an estimator activate an estimate without leadership actions', () => {
    render(
      <EstimateSelectedToolbar
        C={{ bg: '#fff', bgWhite: '#fff', border: '#ddd', text: '#111' }}
        badge={() => style}
        btnB={style}
        btnG={style}
        btnGr={style}
        btnO={style}
        estimateKind={() => ({ label: 'Смета' })}
        estimatePackage={() => 'Общестрой'}
        estimateStatusView={() => ({ label: 'Черновик' })}
        estimateTypeIcon={() => null}
        estimatesList={[]}
        hasDiff={false}
        issueCount={0}
        onAiAnalysis={jest.fn()}
        onExport={jest.fn()}
        onHistory={jest.fn()}
        onNormalize={jest.fn()}
        onOpenWorkAssignment={jest.fn()}
        onPreview={jest.fn()}
        onToggleTemplate={jest.fn()}
        sameEstimateGroup={() => false}
        selectedEstimate={{ name: 'Черновик сметчика', status: 'Черновик' }}
        setEstimateStatusRemote={jest.fn()}
        showLeadership={false}
        canActivate
      />,
    );
    expect(screen.queryByRole('button', {name: 'Назначить работы'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Ещё'}));
    expect(screen.getByRole('button', {name: 'Согласовать'})).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Добавить в шаблоны'})).not.toBeInTheDocument();
  });
});


test('offers the local estimate draft only when a caller provides access, and blocks dirty drafts', () => {
  const onPreviewLocalEstimate = jest.fn();
  const props = {
    C:{bg:'#fff',text:'#111'}, badge:()=>style, btnB:style, btnG:style, btnGr:style, btnO:style,
    estimateKind:()=> 'Заказчик', estimatePackage:()=> 'Основная', estimateStatusView:()=> ({label:'Активная'}),
    estimateTypeIcon:()=> null, estimatesList:[], sameEstimateGroup:()=>false,
    selectedEstimate:{name:'Смета',status:'Активная'},
  };
  const {rerender} = render(<EstimateSelectedToolbar {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'Ещё'}));
  expect(screen.queryByRole('button',{name:'ЛСР — черновик'})).toBeNull();
  rerender(<EstimateSelectedToolbar {...props} onPreviewLocalEstimate={onPreviewLocalEstimate} localEstimateBusy/>);
  expect(screen.getByRole('button',{name:'ЛСР — черновик'})).toBeDisabled();
  rerender(<EstimateSelectedToolbar {...props} onPreviewLocalEstimate={onPreviewLocalEstimate}/>);
  fireEvent.click(screen.getByRole('button',{name:'ЛСР — черновик'}));
  expect(onPreviewLocalEstimate).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button',{name:'ЛСР — черновик'})).toBeNull();
});
