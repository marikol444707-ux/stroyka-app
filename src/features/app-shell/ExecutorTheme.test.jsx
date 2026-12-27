import React from 'react';
import {render, screen} from '@testing-library/react';
import {buildAppRenderContext} from './buildAppRenderContext';

jest.mock('../estimates/estimatePageActions', () => ({createEstimatePageActions: () => ({})}));
jest.mock('../../app/lazyComponents', () => ({
  MasterCabinetPage: ({darkMode}) => <span>{darkMode ? 'Тёмная' : 'Светлая'}</span>,
}));

test.each(['мастер', 'бригадир', 'субподрядчик'])('тема доходит через ранний маршрут до кабинета — %s', role => {
  const route = darkMode => buildAppRenderContext({
    user: {id: 9, role}, ui: {darkMode, C: {}},
    actionGroups: {documentActions: {}, supplyActions: {}, workJournalActions: {}, supplyPlanningUi: {}},
  }).earlyRoleRoute;
  const {rerender} = render(route(false));
  expect(screen.getByText('Светлая')).toBeInTheDocument();
  rerender(route(true));
  expect(screen.getByText('Тёмная')).toBeInTheDocument();
});
