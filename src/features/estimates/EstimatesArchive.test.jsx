import {fireEvent,render,screen} from '@testing-library/react';
import EstimatesPage from './EstimatesPage';
import EstimatesListToolbar from '../../components/EstimatesListToolbar';
import EstimatesListView from '../../components/EstimatesListView';
import EstimateSearchResults from '../../components/EstimateSearchResults';
import ArchivedEstimateDetails from '../projects/ArchivedEstimateDetails';

const empty=()=>null;
const first={id:11,companyId:2,name:'Лицей',archived:false};
const second={id:12,companyId:2,name:'Сад',archived:false};
const closed={...first,status:'Завершён',archived:true};
const rows=[
  {id:24,projectId:11,companyId:2,projectName:'Лицей',name:'Демонтаж старый',status:'Активная'},
  {id:25,projectId:11,companyId:2,projectName:'Лицей',name:'Демонтаж черновой',status:'Черновик'},
  {id:26,projectId:12,companyId:2,projectName:'Сад',name:'Демонтаж новый',status:'Активная'},
  {id:27,projectId:12,companyId:2,projectName:'Сад',name:'Демонтаж версия',status:'Архив'},
  {id:28,projectId:11,companyId:2,projectName:'Лицей',name:'Демонтаж прежний',status:'Архив'}
];
const ctx={
  user:{role:'директор'},estimatesTab:'list',C:{},badge:()=>({}),EstimatesTabsNav:empty,
  EstimatesListToolbar,EstimatesListView,EstimateSearchResults,
  estimatesList:rows,visibleEstimatesForCurrentUser:list=>list,estimateSearch:'демонтаж',
  estimateGroupKey:e=>String(e.projectId),activeEstimateFromList:list=>list[0],estimateUpdatedTs:e=>e.id,
  estimatePackage:()=> 'Основная',estimateKind:()=> 'Заказчик',estimateTotal:()=>0,
  isGlobalEstimateTemplate:e=>Boolean(e.isTemplate),isArchivedEstimate:e=>e.status==='Архив',
  setEstimateProjectFilter:jest.fn(),setEstimateSearch:jest.fn(),showArchivedEstimates:false,
};

test('archiving a project removes its selection, search results, filter and counters without losing versions',()=>{
  const view=(p,more={})=><EstimatesPage ctx={{...ctx,projects:[p,second],...more}}/>;
  const {rerender}=render(view(first));
  expect(screen.getByText('Согласованные: 2')).toBeInTheDocument();
  expect(screen.getByText('Демонтаж черновой')).toBeInTheDocument();
  expect(screen.queryByText('Демонтаж версия')).toBeNull();
  rerender(view(closed,{estimateProjectFilter:'Лицей',selectedEstimate:rows[0]}));
  expect(ctx.setEstimateProjectFilter).toHaveBeenCalledWith('');
  expect(screen.getByTitle('Фильтр смет по объекту')).toHaveValue('');
  expect(screen.queryByRole('option',{name:'Лицей'})).toBeNull();
  expect(screen.getByText('Согласованные: 1')).toBeInTheDocument();
  expect(screen.getByText('Черновики: 0')).toBeInTheDocument();
  expect(screen.getByText('Предыдущие: 1')).toBeInTheDocument();
  expect(screen.getByText('Демонтаж новый')).toBeInTheDocument();
  expect(screen.queryByText('Демонтаж старый')).toBeNull();
  rerender(view(closed,{showArchivedEstimates:true}));
  expect(screen.getByText('Демонтаж версия')).toBeInTheDocument();
  expect(screen.queryByText('Демонтаж прежний')).toBeNull();
  rerender(view(first));
  expect(screen.getByText('Согласованные: 2')).toBeInTheDocument();
  expect(screen.getByText('Демонтаж старый')).toBeInTheDocument();
  expect(rows.map(r=>r.status)).toEqual(['Активная','Черновик','Активная','Архив','Архив']);
});

test('same name in another company cannot leak a closed row into active search',()=>{
  const another={...first,id:13,companyId:3};
  render(<EstimatesPage ctx={{...ctx,projects:[closed,another],
    estimatesList:[rows[0],{...rows[2],companyId:3,projectId:13,projectName:'Лицей'}]}}/>);
  expect(screen.getByText('Демонтаж новый')).toBeInTheDocument();
  expect(screen.queryByText('Демонтаж старый')).toBeNull();
  expect(screen.getByText('Согласованные: 1')).toBeInTheDocument();
});

test.each(['list','import'])('only current projects remain selectable on %s',tab=>{
  const Form=({projects,newEstimate})=><p>{projects.map(p=>p.name).join(',')+' / '+(newEstimate.projectId||'пусто')}</p>;
  render(<EstimatesPage ctx={{...ctx,estimatesTab:tab,projects:[closed,second],showForm:true,
    newEstimate:{projectId:11,projectName:'Лицей'},EstimateCreateFormFields:Form,
    EstimateImportView:Form,EstimateCreateActions:empty}}/>);
  expect(screen.getByText('Сад / пусто')).toBeInTheDocument();
});

test('the project archive opens a read-only estimate without activating the editor',()=>{
  const est={...rows[0],sections:[{name:'Работы',items:[{name:'Подготовка',quantity:11,unit:'м'}]}]};
  render(<ArchivedEstimateDetails estimate={est} C={{}} fmtMeasure={(val,u)=>val+' '+u}/>);
  fireEvent.click(screen.getByRole('button',{name:'Открыть смету для просмотра'}));
  expect(screen.getByText('Подготовка')).toBeInTheDocument();
  expect(screen.getByText('11 м')).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).toBeNull();
});


test('same-named projects have distinct cards and scoped search, with a return to the object',()=>{
  const namesake={...second,name:'Лицей'};
  const estimates=[rows[0],{...rows[2],projectName:'Лицей'}];
  const navigateTo=jest.fn(),setExpandedProject=jest.fn(),setActiveProjectTab=jest.fn();
  const view=(filter='')=><EstimatesPage ctx={{...ctx,projects:[first,namesake],
    estimatesList:estimates,estimateProjectFilter:filter,navigateTo,setExpandedProject,setActiveProjectTab}}/>;
  const {rerender}=render(view());
  expect(screen.getByRole('button',{name:/🏗️ Лицей · объект №11/})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:/🏗️ Лицей · объект №12/})).toBeInTheDocument();
  rerender(view('project:2:11'));
  expect(screen.getByTitle('Фильтр смет по объекту')).toHaveValue('project:2:11');
  expect(screen.getByText('Демонтаж старый')).toBeInTheDocument();
  expect(screen.queryByText('Демонтаж новый')).toBeNull();
  expect(screen.getByText('Согласованные: 1')).toBeInTheDocument();
  fireEvent.change(screen.getByTitle('Фильтр смет по объекту'),{target:{value:'project:2:12'}});
  expect(ctx.setEstimateProjectFilter).toHaveBeenCalledWith('project:2:12');
  rerender(view('project:2:12'));
  expect(screen.queryByText('Демонтаж старый')).toBeNull();
  expect(screen.getByText('Демонтаж новый')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'К объекту: Лицей · объект №12'}));
  expect(navigateTo).toHaveBeenCalledWith('projects');
  expect(setExpandedProject).toHaveBeenCalledWith(12);
  expect(setActiveProjectTab).toHaveBeenCalledWith('Смета');
});
