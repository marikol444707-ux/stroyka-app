import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { PartnerStatisticsPage, ReferralCompanyPage } from './PartnerPages';

const originalFetch = global.fetch;
const response = data => ({ok:true, json:async () => data});
afterEach(() => { global.fetch = originalFetch; });

test('private partner page submits only the token and shows aggregate figures', async () => {
  global.fetch = jest.fn().mockResolvedValue(response({
    name:'Партнёр А', stats:{referred:3, active:2, accrued:'150.00', paid:'50.00', outstanding:'100.00'},
  }));
  render(<PartnerStatisticsPage API="/api" token="fixture" />);
  expect(await screen.findByText('Партнёр А')).toBeInTheDocument();
  expect(screen.getByText('100,00 ₽')).toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledWith('/api/site/referral-statistics', expect.objectContaining({
    method:'POST', credentials:'omit', body:'{"token":"fixture"}',
  }));
});

test('referral code from link is editable and goes with consent into the existing company request', async () => {
  global.fetch = jest.fn().mockResolvedValue(response({ok:true}));
  render(<ReferralCompanyPage API="/api" initialCode="A1B2C3D4E5" />);
  expect(screen.getByLabelText('Промокод партнёра')).toHaveValue('A1B2C3D4E5');
  for (const [label, value] of [['Организация','ООО Тест'], ['Контактное лицо','Иван'],
    ['Электронная почта','test@example.test'], ['Промокод партнёра','F1B2C3D4E5']]) {
    fireEvent.change(screen.getByLabelText(label), {target:{value}});
  }
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', {name:'Подать заявку'}));
  expect(await screen.findByRole('status')).toHaveTextContent('Заявка принята');
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({
    referralCode:'F1B2C3D4E5', contactConsent:true, companyName:'ООО Тест',
  });
});
