import {render, screen} from '@testing-library/react';
import EstimatesPage from './EstimatesPage';
import EstimatesTabsNav from '../../components/EstimatesTabsNav';
import EstimatesListToolbar from '../../components/EstimatesListToolbar';

const empty = () => null;
const context = (role, tab='list') => ({
  user:{role:'директор'}, companyContext:{mode:'company', selectedCompany:{role}},
  estimatesTab:tab, C:{}, estimatesList:[], visibleEstimatesForCurrentUser:list=>list,
  EstimatesTabsNav, EstimatesListToolbar, EstimateSearchResults: empty, EstimatesListView: empty,
  EstimateImportView: () => <p>Форма импорта</p>,
  EstimateCreateFormFields: () => <p>Форма создания</p>, EstimateCreateActions:empty,
  showForm:true, isGlobalEstimateTemplate:()=>false,
});

test.each(['list', 'import', 'norms'])('foreman cannot enter estimate creation via a preserved %s tab', tab => {
  render(<EstimatesPage ctx={context('прораб',tab)}/>);
  expect(screen.getByTitle('Фильтр смет по объекту')).toBeInTheDocument();
  expect(screen.queryByText(/Форма создания|Форма импорта/)).toBeNull();
  expect(screen.queryAllByRole('button', {name:/Импорт Гранд|Нормы материалов|Прайс-листы|Новая смета|Сгенерировать ИИ/})).toHaveLength(0);
});

test.each(['директор', 'зам_директора', 'сметчик'])('%s retains estimate tools', role=>{
  render(<EstimatesPage ctx={context(role)}/>);
  expect(screen.getAllByRole('button', {name:/Импорт Гранд|Нормы материалов|Прайс-листы|Новая смета|Сгенерировать ИИ/})).toHaveLength(5);
});
