import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ProjectDirectorMapPanel from './ProjectDirectorMapPanel';
import { buildDirectorMapContract } from './buildDirectorMapContract';
import { canReadProjectFinance } from '../../utils/accessUtils';

const project = { id: 8, name: 'Школа', companyId: 2 };
const context = { mode: 'all_companies', companies: [
  {companyId: 2, role:'директор'}, {companyId: 3, role:'прораб'},
]};

test('changing the company role clears financial indicators, filters and active selection', () => {
  const panel = showFinance => <ProjectDirectorMapPanel sandbox={false}
    contract={buildDirectorMapContract({project, showFinance,
      stages:[{id:7, projectId:8, name:'Стяжка', budget:700, workPackage:'Основная'}],
      projectPayments:[{projectId:8, amount:520.25}],
      supplierInvoices:[{projectId:8, amount:300, paidAmount:125}]})}/>;
  const {rerender} = render(panel(true));
  expect(screen.getByText('Поступило от заказчика')).toBeInTheDocument();
  expect(screen.getByText('Обязательства')).toBeInTheDocument();
  expect(screen.getByText('План денег')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name:'Деньги'}));
  rerender(panel(false));
  expect(screen.getByRole('button', {name:'Все'})).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByText('Поступило от заказчика')).toBeNull();
  expect(screen.queryByText('Обязательства')).toBeNull();
  expect(screen.queryByText('План денег')).toBeNull();
  expect(screen.queryByText('Деньги')).toBeNull();
  expect(screen.getAllByText('Стяжка').length).toBeGreaterThan(0);
});

test('director map header keeps a readable project title beside wrapping filters', () => {
  render(<ProjectDirectorMapPanel sandbox={false}
    contract={buildDirectorMapContract({project:{id:5, name:'Кисловодск — Лицей (тестовый прогон)', status:'В работе'}, showFinance:true})}/>);
  expect(screen.getAllByText(/Кисловодск — Лицей \(тестовый прогон\)/).length).toBeGreaterThan(0);
  expect(screen.getByLabelText('Фильтры карты')).toBeInTheDocument();
});

test('project finance follows the membership of the project company in the combined view', () => {
  expect(canReadProjectFinance(project, context)).toBe(true);
  expect(canReadProjectFinance({...project,companyId:3}, context)).toBe(false);
  expect(canReadProjectFinance({...project,companyId:4}, context)).toBe(false);
  expect(canReadProjectFinance({id:9}, context)).toBe(false);
  expect(canReadProjectFinance(project, {...context,loading:true})).toBe(false);
  expect(canReadProjectFinance(project, {...context,companies:[...context.companies,context.companies[0]]})).toBe(false);
});

test.each(['заказчик','прораб','сметчик','главный_инженер','бухгалтер','зам_директора','директор'])(
  'selected company role %s governs financial display', role => {
    const member = {companyId:2,role};
    const selected = {mode:'company',selectedCompanyId:2,selectedCompany:member};
    expect(canReadProjectFinance(project, selected)).toBe(['бухгалтер','зам_директора','директор'].includes(role));
    expect(canReadProjectFinance(project, {...selected,selectedCompanyId:4})).toBe(false);
    expect(canReadProjectFinance(project, {...selected,selectedCompany:{...member,active:false}})).toBe(false);
  });
