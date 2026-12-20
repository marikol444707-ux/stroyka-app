import { fireEvent, render, screen } from '@testing-library/react';
import SectionPicker from './SectionPicker';

const original = global.fetch;
afterEach(()=>{global.fetch=original;});
const company = {companyId:2,companyName:'Мосты',platformAccountId:4,inn:'100021',companyActive:true,invoiceManaged:false};
const invoice = (state, code, id) => ({id, number:'MOD-'+id, start:'2026-11-01', finish:'2026-12-01',
  state,lines:[{code,quantity:2}]});
const response = (patch={}) => ({ok:true,json:async()=>({companyId:2,
  products:[{code:'extra_users'},{code:'extra_projects'},{code:'jev_procurement'}],
  invoices:[invoice('pending','extra_users',7),invoice('paid','extra_projects',8)],...patch})});
const open = () => fireEvent.click(screen.getByText('Подобрать услуги по разделам'));

test('filter 19 topics using only this company’s actual orders, without issuing anything',async()=>{
  global.fetch=jest.fn(async()=>response());
  render(<SectionPicker company={company} API="/api"/>);
  expect(global.fetch).not.toHaveBeenCalled();
  open();
  expect(await screen.findByText('Все · 19')).toBeInTheDocument();
  expect(screen.getByText(/MOD-7 · Ждём оплату/)).toBeInTheDocument();
  expect(screen.getByText(/MOD-8 · Оплачено/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('К заказу · 1'));
  expect(screen.getByLabelText('Поиск заказов JEV')).toBeInTheDocument();
  expect(screen.queryByLabelText('Склад')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Проекты')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Обсудить · 16'));
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'аоср'}});
  fireEvent.click(screen.getByLabelText('Исполнительная документация'));
  expect(screen.getByLabelText('Выбранные темы').value).toContain('АОСР');
  expect(screen.getByLabelText('Выбранные темы').value).not.toContain('MOD-');
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch).toHaveBeenCalledWith('/api/system/companies/2/module-catalog',{cache:'no-store'});
});

test('wrong company and a malformed reply cannot become prices or billing actions',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(response({companyId:3})).mockResolvedValueOnce(response({invoices:[null]}));
  render(<SectionPicker company={company}/>);
  open();
  fireEvent.click(await screen.findByText(/Не удалось сверить/));
  expect(await screen.findByText(/Не удалось сверить/)).toBeInTheDocument();
  expect(screen.queryByText(/MOD-/)).toBeNull();
});

test('legacy access, scheduled and paused services are not offered twice',async()=>{
  global.fetch=jest.fn(async()=>response({invoices:[invoice('scheduled','extra_projects',10),invoice('paid','jev_procurement',9)]}));
  const {rerender}=render(<SectionPicker company={{...company,invoiceManaged:true,enabled:false}}/>);
  open();
  expect(await screen.findByText('Оплачено · поиск на паузе')).toBeInTheDocument();
  expect(screen.getByText('К заказу · 1')).toBeInTheDocument();
  expect(screen.getByText('Подключено · 0')).toBeInTheDocument();
  rerender(<SectionPicker company={{...company,enabled:true}}/>);
  expect(await screen.findByText('JEV без ограничения срока')).toBeInTheDocument();
});

test('legacy backend stays read only and changing companies clears the previous selection',()=>{
  global.fetch=jest.fn();
  const legacy={...company,invoiceManaged:undefined};
  const {rerender}=render(<SectionPicker company={legacy}/>);
  open();
  fireEvent.click(screen.getByLabelText('Сметы'));
  expect(screen.getByLabelText('Выбранные темы').value).toContain('Мосты');
  rerender(<SectionPicker company={{...legacy,companyId:3,companyName:'Строй'}}/>);
  expect(screen.queryByLabelText('Выбранные темы')).toBeNull();
  expect(screen.queryByText('Можно заказать')).toBeNull();
  expect(global.fetch).not.toHaveBeenCalled();
  rerender(<SectionPicker company={{...company,isDemo:true}}/>);
  expect(screen.queryByText('Подобрать услуги по разделам')).toBeNull();
});
