import React from 'react';
import { render, screen } from '@testing-library/react';
import { Archive, FolderKanban, Plus } from 'lucide-react';
import ProjectsPage from './ProjectsPage';
import ProjectCardHeader from '../../components/ProjectCardHeader';
import { isLeadershipUser, visibleProjectsForUser } from '../../utils/accessUtils';

const row = {id: 5, companyId: 4, name: 'Корпус', status: 'В работе', budget: 4000};

function page({role = 'прораб', assignedProjects = [5], company = {}, ...overrides} = {}) {
  const user = {id: 9, role, assignedProjects};
  return <ProjectsPage ctx={{
    C: {}, badge: () => ({}), Archive, Plus, FolderKanban, ProjectCardHeader,
    user, isLeadership: () => isLeadershipUser(user), projects: [], estimatesList: [],
    companyContext: {mode: 'company', selectedCompanyId: 4, selectedCompany: {companyId: 4, role}, ...company},
    visibleProjects: rows => visibleProjectsForUser(rows, user),
    projectBudgetSpent: () => ({total: 1000}), ...overrides,
  }}/>;
}

test('прораб не видит предложения создать объект, когда список пуст или назначены другие объекты', () => {
  const {rerender} = render(page());
  expect(screen.getByRole('status')).toHaveTextContent(/Нет доступных активных объектов/);
  expect(screen.getByRole('status')).toHaveTextContent(/назначение/i);
  expect(screen.queryByText(/создайте первый|новый проект/i)).toBeNull();
  rerender(page({projects: [row], assignedProjects: [6]}));
  expect(screen.getByRole('status')).toHaveTextContent(/Нет доступных активных объектов/);
  expect(screen.queryByText('Корпус')).toBeNull();
  rerender(page({projects: [row]}));
  expect(screen.getByText('Корпус')).toBeVisible();
  expect(screen.queryByText(/4000|4 000|назначение/i)).toBeNull();
  expect(screen.queryByRole('button', {name: 'Новый проект'})).toBeNull();
});

test('архив и активные объекты различаются, доступный архив можно открыть', () => {
  const archived = {...row, archived: true};
  const {rerender} = render(page({projects: [archived]}));
  expect(screen.getByRole('button', {name: 'Архив'})).toBeEnabled();
  expect(screen.getByRole('status')).toHaveTextContent(/активных объектов/);
  rerender(page({showArchive: true, projects: [row]}));
  expect(screen.getByRole('status')).toHaveTextContent(/Архив пуст/);
  expect(screen.queryByText(/назначение|создайте/i)).toBeNull();
});

test('при смене компании загрузка и ошибка не выдаются за отсутствие назначений', () => {
  const {rerender} = render(page({company: {loading: true}}));
  expect(screen.getByRole('status')).toHaveTextContent(/Загружаем/);
  rerender(page({company: {error: 'Технические детали'}}));
  expect(screen.getByRole('status')).toHaveTextContent(/Не удалось загрузить/);
  expect(screen.queryByText(/назначение|создайте|Технические детали/i)).toBeNull();
});

test('подсказка создать проект остаётся при доступной кнопке заместителя', () => {
  render(page({role: 'зам_директора'}));
  expect(screen.getByRole('button', {name: 'Новый проект'})).toBeEnabled();
  expect(screen.getByRole('status')).toHaveTextContent(/Новый проект/);
});
