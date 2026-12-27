import React from 'react';
import {render, screen, fireEvent} from '@testing-library/react';
import SettingsPage from './SettingsPage';
import {createCompanyRequisitesForm} from '../features/settings/settingsInitialForms';

const props = () => ({
  API:'',C:{},btnG:{},btnO:{},inp:{},card:{},selectedCompanyId:3,user:{role:'бухгалтер'},
  setNewCompanyDoc:jest.fn(),setShowForm:jest.fn(),companyDocuments:[],companyRequisites:{},
  companyReqForm:createCompanyRequisitesForm(),
});

test('ОКПО хранится текстом, ошибка длины блокирует сохранение, главбух вводится отдельно',()=>{
  const p={...props(),settingsTab:'requisites',setCompanyReqForm:jest.fn(),saveCompanyRequisites:jest.fn()};
  const view=render(<SettingsPage {...p}/>);
  fireEvent.change(screen.getByLabelText('ОКПО'),{target:{value:'00123456'}});
  expect(p.setCompanyReqForm).toHaveBeenCalledWith(expect.objectContaining({okpo:'00123456'}));
  fireEvent.change(screen.getByLabelText('Главный бухгалтер'),{target:{value:'Петрова А.'}});
  expect(p.setCompanyReqForm).toHaveBeenCalledWith(expect.objectContaining({chiefAccountant:'Петрова А.'}));
  view.rerender(<SettingsPage {...p} companyReqForm={{...p.companyReqForm,okpo:'123'}}/>);
  expect(screen.getByText('Сохранить реквизиты')).toBeDisabled();
  view.rerender(<SettingsPage {...p} companyReqForm={{...p.companyReqForm,okpo:'0012345678'}}/>);
  expect(screen.getByText('Сохранить реквизиты')).toBeEnabled();
});
