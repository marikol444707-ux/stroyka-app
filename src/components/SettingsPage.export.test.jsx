import React from 'react';
import { render, screen } from '@testing-library/react';

import SettingsPage from './SettingsPage';

jest.mock('./SitePricingSettingsPanel', () => () => null);
jest.mock('../features/client-account/ClientContractsReadOnlyPanel', () => () => null);

const props = (role) => ({
  API: '', C: {text:'#111', textSec:'#666'}, btnB:{}, btnG:{}, btnO:{}, btnR:{}, card:{}, inp:{},
  selectedCompanyId: 10, companyDocuments: [], companyReqForm:{}, companyRequisites:{},
  newCompanyDoc:{name:'', docType:'Устав', expiresAt:'', fileUrl:''},
  settingsTab:'requisites', showForm:false, user:{role},
  loadAll:jest.fn(), setNewCompanyDoc:jest.fn(), setShowForm:jest.fn(),
  setShowPhotoModal:jest.fn(), setSettingsTab:jest.fn(), uploadPhoto:jest.fn(),
  saveCompanyRequisites:jest.fn(), setCompanyReqForm:jest.fn(), setCompanyRequisites:jest.fn(),
});

beforeEach(() => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({items: []})}));
});

test('the director sees the company export entry in settings', () => {
  render(<SettingsPage {...props('директор')} />);
  expect(screen.getByRole('button', {name: 'Выгрузить все данные компании'})).toBeEnabled();
});

test('other roles do not see the company export entry', () => {
  render(<SettingsPage {...props('бухгалтер')} />);
  expect(screen.queryByRole('button', {name: 'Выгрузить все данные компании'})).toBeNull();
});

test('partial requisites do not look complete',()=>{
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({items:[]})}));
  render(<SettingsPage {...props('директор')} companyRequisites={{fullName:'Пример'}}/>);
  expect(screen.queryByText(/Реквизиты компании сохранены/)).toBeNull();
  expect(screen.getByText(/Не заполнены/)).toHaveTextContent('ИНН');
});
