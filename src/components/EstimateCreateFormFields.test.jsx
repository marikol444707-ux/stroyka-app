import {render, screen} from '@testing-library/react';
import EstimateCreateFormFields from './EstimateCreateFormFields';
import EstimateImportSettings from './EstimateImportSettings';

const estimate = {projectId:'', name:'', version:'1.0', smetaType:'Заказчик', workPackage:'Основная', status:'Активная'};

test('an estimator cannot choose an active estimate and the draft is forced', () => {
  const setNewEstimate = jest.fn();
  render(<EstimateCreateFormFields inp={{}} projects={[]} newEstimate={estimate} setNewEstimate={setNewEstimate}
    nextEstimateVersionFor={() => '1.0'} estimatePackages={['Основная']} templates={[]} canActivate={false} />);
  expect(screen.getByLabelText('Статус сметы')).toHaveValue('Черновик');
  expect(screen.queryByRole('option', {name:'Активная'})).toBeNull();
  expect(setNewEstimate).toHaveBeenCalledWith(expect.any(Function));
  expect(setNewEstimate.mock.calls[0][0](estimate).status).toBe('Черновик');
});

test('import keeps the active choice for a director and hides it from an estimator', () => {
  const setNewEstimate = jest.fn();
  const {rerender} = render(<EstimateImportSettings inp={{}} projects={[]} newEstimate={estimate} setNewEstimate={setNewEstimate}
    nextEstimateVersionFor={() => '1.0'} estimatePackages={['Основная']} canActivate />);
  expect(screen.getByRole('option', {name:'Активная'})).toBeTruthy();
  rerender(<EstimateImportSettings inp={{}} projects={[]} newEstimate={estimate} setNewEstimate={setNewEstimate}
    nextEstimateVersionFor={() => '1.0'} estimatePackages={['Основная']} canActivate={false} />);
  expect(screen.getByLabelText('Статус сметы')).toHaveValue('Черновик');
  expect(screen.queryByRole('option', {name:'Активная'})).toBeNull();
});
