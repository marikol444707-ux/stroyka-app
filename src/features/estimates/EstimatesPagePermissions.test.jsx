import {fireEvent, render, screen} from '@testing-library/react';
import EstimatesPage from './EstimatesPage';
import EstimatesTabsNav from '../../components/EstimatesTabsNav';
import EstimateSelectedToolbar from '../../components/EstimateSelectedToolbar';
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
  expect(screen.queryAllByRole('button', {name:/Импорт Гранд|Нормы материалов|Прайс-листы|Новая смета|Скрыть форму|Создать с ИИ/})).toHaveLength(0);
});

test.each(['директор', 'зам_директора', 'сметчик'])('%s retains estimate tools', role=>{
  const {rerender} = render(<EstimatesPage ctx={context(role)}/>);
  expect(screen.getByRole('button', {name:'Скрыть форму'})).toHaveAttribute('aria-expanded','true');
  rerender(<EstimatesPage ctx={{...context(role), showForm:false}}/>);
  expect(screen.getByRole('button', {name:'Новая смета'})).toHaveAttribute('aria-expanded','false');
  expect(screen.getAllByRole('button', {name:/Импорт Гранд|Нормы материалов|Прайс-листы|Новая смета|Скрыть форму|Создать с ИИ/})).toHaveLength(5);
});


test('selected complete estimate opens a local draft only for the chosen authorized company and saved data',()=>{
  const showPreview=jest.fn();
  const estimate={id:1,companyId:2,projectId:3,smetaType:'Заказчик',sectionsLoaded:true,name:'Смета',status:'Активная',
    sections:[{name:'Работы',items:[{name:'Монтаж',quantity:1,priceWork:100,unit:'шт'}]}]};
  const scoped={...context('директор'),showForm:false,selectedEstimate:estimate,projects:[{id:3,companyId:2,name:'Лицей'}],
    companyContext:{mode:'company',selectedCompanyId:2,selectedCompany:{companyId:2,role:'директор'}},
    EstimateSelectedToolbar, EstimateImportValidationBanner:empty, WorkAssignmentStatusPanel:empty,
    EstimateDuplicateWorkSummaryPanel:empty, EstimateAddSectionForm:empty, EstimateSectionsEditor:empty, EstimateTotalCard:empty,
    estimateQualityRows:()=>[], estimateDiffBaseFor:()=>null, estimateKind:()=> 'Заказчик',estimatePackage:()=> 'Основная',
    estimateStatusView:()=>({label:'Активная'}),estimateTypeIcon:()=>null, badge:()=>({}),sameEstimateGroup:()=>false,estimateItemTotal:()=>100,
    showPreview,estimateSaveState:{status:'idle'}};
  const {rerender}=render(<EstimatesPage ctx={scoped}/>);
  fireEvent.click(screen.getByRole('button',{name:'Ещё'}));
  fireEvent.click(screen.getByRole('button',{name:'ЛСР — черновик'}));
  expect(showPreview).toHaveBeenCalledWith(expect.stringContaining('100,00 ₽'),'ЛСР — черновик');
  rerender(<EstimatesPage ctx={{...scoped,estimateSaveState:{status:'dirty'}}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Ещё'}));
  expect(screen.getByRole('button',{name:'ЛСР — черновик'})).toBeDisabled();
  rerender(<EstimatesPage ctx={{...scoped,companyContext:{mode:'company',selectedCompanyId:3,selectedCompany:{companyId:3,role:'директор'}}}}/>);
  expect(screen.queryByRole('button',{name:'ЛСР — черновик'})).not.toBeInTheDocument();
  expect(showPreview).toHaveBeenCalledTimes(1);
});
