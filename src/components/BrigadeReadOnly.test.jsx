import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import Calculation from './ProjectBrigadeCalculationTab';

const project = {id:2,companyId:3,name:'Каркас'};
const draft = {id:4,companyId:3,projectId:2,projectName:'Каркас',brigadeName:'Первая',
  status:'Черновик',totalAmount:123,doneAmount:123,pricelistId:12};
const props = {project,user:{role:'директор'},brigadeContracts:[draft],C:{},card:{},
  newBrigadeItem:{},UNITS:[],brigadeContractItems:[],brigadePayments:[],showFinance:true,showLeadership:true,
  staff:[],companyRequisites:{},showPreview:jest.fn(),estimatesList:[]};

test.each([
  ['сметчик',{}],['прораб',{}],['директор',{archived:true}],['директор',{status:'Завершён'}],
])('restricts changes for selected company role %s on %j', (role,flags)=>{
  const context = {selectedCompany:{role,companyId:3}};
  const p = {...props,project:{...project,...flags},companyContext:context};
  const {rerender}=render(<Calculation {...p}/>);
  fireEvent.click(screen.getByText(/История и черновики/));
  expect(screen.queryByTitle('Аннулировать черновик')).not.toBeInTheDocument();
  rerender(<Calculation {...p} selectedBrigadeContract={draft}/>);
  expect(screen.queryByText('Загрузить подписанный договор')).not.toBeInTheDocument();
  expect(screen.queryByText('Подгрузить из прайса')).not.toBeInTheDocument();
  expect(screen.queryByText('Записать оплату')).not.toBeInTheDocument();
  if(role==='сметчик'){
    fireEvent.click(screen.getByRole('button',{name:'Договор'}));
    expect(props.showPreview).toHaveBeenCalledWith(expect.stringContaining('brigade-export'),'Договор');
  }
});

test('keeps director controls on the current project only',()=>{
  const {rerender}=render(<Calculation {...props}/>);
  fireEvent.click(screen.getByText(/История и черновики/));
  expect(screen.getByTitle('Аннулировать черновик')).toBeInTheDocument();
  rerender(<Calculation {...props} selectedBrigadeContract={draft}/>);
  expect(screen.getByText('Загрузить подписанный договор')).toBeInTheDocument();
  expect(screen.getByText('Подгрузить из прайса')).toBeInTheDocument();
  rerender(<Calculation {...props} project={{...project,archived:true}} selectedBrigadeContract={{...draft,status:'Подписан'}}/>);
  expect(screen.queryByText('Расторгнуть')).not.toBeInTheDocument();
});
