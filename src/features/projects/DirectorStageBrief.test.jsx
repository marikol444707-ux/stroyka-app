import React from 'react';
import {render, screen} from '@testing-library/react';
import {ProjectListSummary} from './DirectorProjectList';

const project = {id:1,companyId:5,name:'Школа',status:'В работе',deadline:'2099-12-10', budget:2400000};
const stage = {projectId:1, companyId:5, name:'Фасад',status:'В работе',endDate:'2099-12-01',responsible:'Иван Петров'};
const card = (stages, props={}) => <ProjectListSummary project={project} stages={stages} total={500} {...props}/>;

test('ближайший этап берётся по компании и объекту, без привязки по названию',()=>{
  const early = {...stage,name:'Чужой',endDate:'2020-01-01',responsible:'Чужое имя',projectName:project.name};
  render(card([{...early,companyId:null},{...early,projectId:null},{...early,companyId:8},
    {...early,status:'Завершён'},{...early,projectId:4},stage]));
  expect(screen.getByText('Фасад · до 01.12.2099')).toBeVisible();
  expect(screen.getByText(/Иван Петров/)).toBeVisible();
  expect(screen.queryByText(/Чуж/)).toBeNull();
});

test('просрочка, незаполненные поля, заморозка и архив не смешиваются',()=>{
  const {rerender}=render(card([{...stage,endDate:'2020-01-01',responsible:' '}]));
  expect(screen.getByText('Ответственный не назначен')).toBeVisible();
  expect(screen.getByText('Этап просрочен')).toBeVisible();
  rerender(card([{...stage,endDate:'2025-02-31'}]));
  expect(screen.getByText('Нет даты окончания этапа')).toBeVisible();
  rerender(card([{...stage,status:'Заморожен'}]));
  expect(screen.getByText('Этап заморожен')).toBeVisible();
  rerender(card([{...stage,endDate:'2099-12-23'}]));
  expect(screen.getByText('Этап выходит за срок объекта')).toBeVisible();
  rerender(card([stage],{project:{...project,archived:true}}));
  expect(screen.queryByText(/Фасад|Иван Петров/)).toBeNull();
});

test('нет подмены ручного бюджета сметой и нет сумм без разрешения',()=>{
  const {rerender}=render(card([],{cardBudget:0,canSeeFinance:true}));
  expect(screen.getByText('По смете')).toHaveTextContent('2 400 000,00');
  rerender(card([],{cardBudget:18750000,canSeeFinance:true}));
  expect(screen.getByText('Бюджет')).toHaveTextContent('18 750 000,00');
  rerender(card([],{cardBudget:18750000,canSeeFinance:false}));
  expect(screen.queryByText(/Бюджет|По смете|18 750|Расходы/)).toBeNull();
});
