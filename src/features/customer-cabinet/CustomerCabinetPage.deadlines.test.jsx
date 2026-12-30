import React from 'react';
import { render, screen } from '@testing-library/react';
import { CompanyTimeZone } from '../../utils/moscowTime';
import CustomerCabinetPage from '../../components/CustomerCabinetPage';
import useProgressData from './useProgressData';

jest.mock('./useProgressData');

const nativeFetch = global.fetch;
beforeEach(() => { global.fetch = jest.fn(() => new Promise(() => {})); });
afterEach(() => { global.fetch = nativeFetch; });

const props = {
  user: {id:1, role:'заказчик', projectId:3, companyId:2},
  projects: [{id:3, companyId:2, name:'Макет'}],
  customerRecordsLoadState:{stages:{scope:'1:2:3:',status:'ready'}},
  C:{}, card:{}, workJournal:[], hiddenActs:[], unexpectedWorksList:[],
  prescriptionsList:[], contracts:[], computeNotifications:() => [],
};

test('срок объекта и этапов сохраняет календарные даты, время учитывает часовой пояс компании', () => {
  useProgressData.mockReturnValue({loading:false,estimates:[],journal:[]});
  const stage = {companyId:2,projectId:3,id:1,name:'Фасад',status:'В работе'};
  const page = (deadline, dates) => (
    <CompanyTimeZone.Provider value="Asia/Yekaterinburg">
      <CustomerCabinetPage {...props} projects={[{...props.projects[0],deadline}]}
        projectStages={[{...stage,...dates},{...stage,companyId:7,id:2,startDate:'2027-01-11'}]}/>
    </CompanyTimeZone.Provider>
  );
  const {rerender} = render(page('2028-02-29',{startDate:'2026-12-31',endDate:'2027-01-02'}));
  expect(screen.getByText('29.02.2028')).toBeVisible();
  expect(screen.getByText('31.12.2026 — 02.01.2027')).toBeVisible();
  expect(screen.queryByText(/11\.01\.2027|2027-01-11/)).toBeNull();
  rerender(page('2026-12-31T20:30:00Z',{endDate:'2027-01-03'}));
  expect(screen.getByText('01.01.2027 01:30')).toBeVisible();
  expect(screen.getByText('03.01.2027')).toBeVisible();
  rerender(page(null,{}));
  expect(screen.getByText('Не указан')).toBeVisible();
  expect(screen.getByText('Срок не указан')).toBeVisible();
});
