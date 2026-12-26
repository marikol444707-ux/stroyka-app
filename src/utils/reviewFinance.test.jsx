import {render,screen} from '@testing-library/react';
import {portfolioTotals,confirmedProgress} from './projectEconomyUtils';
import {contractGroups} from '../features/projects/ProjectOverviewTab';
import AnalyticsWorkJournalActivityPanel from '../components/AnalyticsWorkJournalActivityPanel';
import DashboardStatsGrid from '../components/DashboardStatsGrid';
import EstimateProjectGroupCard from '../components/EstimateProjectGroupCard';

const project={id:4,companyId:2,name:'Test',budget:0};
const estimate={id:8,companyId:2,projectId:4,projectName:'Test',status:'Активная',smetaType:'Заказчик',
  sectionsLoaded:true,sections:[{items:[{type:'work',quantity:100,priceWork:33.33,name:'Row',doneQuantity:99}]}]};
test('один расчёт бюджета, затрат и прибыли',()=>{
  expect(portfolioTotals([{...project,estimateSummary:{source:'confirmed',done:3333},signedActSummary:{count:1,total:3333}}],[estimate],()=>({works:33.33})))
    .toEqual({budget:3333,expenses:33.33,closed:3333,profit:3299.67});
});
test('на прогресс влияет только подтверждённый журнал',()=>{
  const row={companyId:2,projectId:4,estimateItemKey:'8:0:0',estimateId:8,quantity:1};
  expect(confirmedProgress(project,[estimate],[{...row,status:'Подтверждено'},{...row,status:'На проверке'}]).percent).toBe(1);
});
test('план по черновикам отделён от подписанных договоров',()=>{
  const draft={status:'Черновик'}, signed={status:'Подписан'};
  expect(contractGroups([draft,signed])).toEqual({drafts:[draft],signed:[signed]});
});
test('неподтверждённая сумма в аналитике не учитывается',()=>{
  render(<AnalyticsWorkJournalActivityPanel C={{}} badge={()=>({})} workJournal={[
    {masterName:'User',status:'Подтверждено',total:33.33},
    {masterName:'User',status:'На проверке',total:33.33}]}/>);
  expect(screen.getByText('33,33 ₽')).toBeInTheDocument();
});
test('сводка сохраняет копейки и скрывает деньги без допуска',()=>{
  const props={totalExpenses:33.33,budgetTotal:3333,dashboardProjects:[project]};
  const {rerender}=render(<DashboardStatsGrid {...props}/>);
  expect(screen.getByText('33,33 ₽')).toBeInTheDocument();
  rerender(<DashboardStatsGrid {...props} showMoney={false}/>);
  expect(screen.queryByText('Бюджет')).toBeNull();
  expect(screen.queryByText('Расходы')).toBeNull();
});
test('папка считает только смету заказчика',()=>{
  render(<EstimateProjectGroupCard C={{}} groups={['Заказчик','Материалы'].map(kind=>[kind,[{...estimate,smetaType:kind}]])}
    estimateUpdatedTs={()=>0} estimateKind={e=>e.smetaType} estimatePackage={()=>''} isArchivedEstimate={()=>false} estimateTotal={()=>33.33}/>);
  expect(screen.getByText('33,33 ₽')).toBeInTheDocument();
});
