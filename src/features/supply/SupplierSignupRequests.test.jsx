import React from 'react';
import {render, fireEvent, screen, waitFor} from '@testing-library/react';
import {SupplierSignupReview, SupplierSignupStatus} from './SupplierSignupRequests';
import {createAuthActions} from '../auth/authActions';

const original = global.fetch;
const reply = data=>({ok:true,json:async()=>data});
beforeEach(()=>{global.fetch=jest.fn();});
afterEach(()=>{global.fetch=original;localStorage.clear();});

test('signup sends an allowlist of fields and preserves invitation requirement for other accounts', async()=>{
  const actions=createAuthActions({API:'/api',regCode:'',regPassword:'example-only',regName:'Тест',
    regEmail:'test@example.invalid',regSupplierData:{companyName:'Тест',inn:'1234567890',role:'директор',supplierId:1},
    setLoginError:jest.fn()});
  global.fetch.mockResolvedValue(reply({role:'поставщик',id:10}));
  await actions.handleRegister({});
  expect(global.fetch).not.toHaveBeenCalled();
  await actions.handleRegister({supplierSignup:true,consentAccepted:true});
  const body=JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body).toMatchObject({supplierSignup:true,companyName:'Тест',inn:'1234567890',code:''});
  expect(body).not.toHaveProperty('role');
  expect(body).not.toHaveProperty('supplierId');
});

test('supplier can send only the buyer INN and sees pending status',async()=>{
  global.fetch.mockResolvedValueOnce(reply({state:'new',inn:'1234567890'}))
    .mockResolvedValueOnce(reply({state:'pending',buyerInn:'1234567891'}));
  render(<SupplierSignupStatus API="/api"/>);
  fireEvent.change(await screen.findByLabelText('ИНН покупателя'),{target:{value:'1234567891'}});
  fireEvent.click(screen.getByText('Отправить заявку на привязку'));
  expect(await screen.findByRole('status')).toHaveTextContent('ожидает подтверждения');
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({buyerInn:'1234567891'});
});

test('buyer explicitly confirms one matched card and sends its company and revision',async()=>{
  global.fetch.mockResolvedValueOnce(reply({items:[{id:4,revision:2,cards:[{id:10,name:'Тест'}]}]}))
    .mockResolvedValueOnce(reply({ok:true}));
  render(<SupplierSignupReview companyId={3} API="/api"/>);
  fireEvent.click(screen.getByText('Проверить заявки поставщиков'));
  const button=await screen.findByText('Подтвердить привязку');
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button);
  await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Новых заявок нет'));
  expect(global.fetch.mock.calls[1][1].headers['X-Company-Id']).toBe('3');
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({action:'approve',id:4,companyId:3,revision:2,cardId:10});
});

test('multiple candidates prevent approval and still allow refusal',async()=>{
  global.fetch.mockResolvedValueOnce(reply({items:[{id:2,cards:[{id:1},{id:2}]}]}));
  render(<SupplierSignupReview companyId={3} API="/api"/>);
  fireEvent.click(screen.getByText('Проверить заявки поставщиков'));
  expect(await screen.findByText('Отклонить заявку')).toBeEnabled();
  expect(screen.queryByText('Подтвердить привязку')).not.toBeInTheDocument();
});
