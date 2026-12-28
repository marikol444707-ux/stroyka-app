import React from 'react';
import {act,fireEvent,render,screen} from '@testing-library/react';
import CustomerSalesDraftPanel from './CustomerSalesDraftPanel';

const project={id:3,companyId:2,name:'Объект',client:'Заказчик',contractNumber:'Д-1'};
const profile={companyId:2,fullName:'Учебная компания',inn:'1234567890',legalAddress:'Адрес',
  bankName:'Банк',bik:'123456789',rs:'12345678901234567890',ks:'12345678901234567891'};
const response=data=>({ok:true,json:async()=>data});
const props={project,companyId:2,card:{},button:{},showPreview:jest.fn()};
const change=(label,value)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
const open=()=>fireEvent.click(screen.getByRole('button',{name:'Счёт / акт заказчику'}));
beforeEach(()=>{props.showPreview.mockClear();global.fetch=jest.fn().mockResolvedValue(response(profile));});
afterEach(()=>jest.restoreAllMocks());

test('explicit company profile, manual lines, VAT and preview without writing data',async()=>{
  render(<CustomerSalesDraftPanel {...props}/>);
  open();
  await screen.findByText(/Учебная компания/);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toMatch(/\/company-requisites$/);
  expect(fetch.mock.calls[0][1].headers).toEqual({'X-Company-Mode':'company','X-Company-Id':'2'});
  const preview=screen.getByRole('button',{name:'Предпросмотр документа заказчику'});
  expect(preview).toBeDisabled();
  change('Номер документа','1');
  change('ИНН заказчика','1234567890');
  change('Адрес заказчика','Учебный адрес');
  change('Наименование 1','Услуга');
  change('Ед. изм. 1','усл');
  change('Количество 1','2');
  change('Цена за единицу с НДС, ₽ 1','122');
  expect(preview).toBeDisabled();
  change('Ставка НДС 1','22');
  expect(preview).toBeEnabled();
  fireEvent.click(preview);
  expect(props.showPreview).toHaveBeenCalledWith(expect.stringContaining('244,00'),'Счёт на оплату · черновик');
  expect(fetch).toHaveBeenCalledTimes(1);
  change('Вид расчётного документа','act');
  expect(preview).toBeDisabled();
  change('Начало периода','2026-12-01');
  change('Окончание периода','2026-12-02');
  change('Дата документа','2026-12-03');
  fireEvent.click(preview);
  expect(props.showPreview).toHaveBeenLastCalledWith(expect.stringContaining('Период выполнения'),'Акт выполненных работ (услуг) · черновик');
});
test('mismatched profile is rejected and does not expose another company',async()=>{
  fetch.mockResolvedValue(response({...profile,companyId:4,fullName:'Чужие данные'}));
  render(<CustomerSalesDraftPanel {...props}/>);
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить реквизиты выбранной компании');
  expect(screen.queryByText(/Чужие данные/)).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Предпросмотр документа заказчику'})).toBeDisabled();
});
test('project with a different company cannot open the draft',()=>{
  render(<CustomerSalesDraftPanel {...props} companyId={4}/>);
  expect(screen.queryByRole('button',{name:'Счёт / акт заказчику'})).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});
test('closing a pending draft abandons profile response',async()=>{
  let finish;
  fetch.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  render(<CustomerSalesDraftPanel {...props}/>);
  open();
  const signal=fetch.mock.calls[0][1].signal;
  fireEvent.click(screen.getByRole('button',{name:'Закрыть черновик'}));
  expect(signal.aborted).toBe(true);
  await act(async()=>finish(response(profile)));
  expect(screen.queryByText(/Учебная компания/)).not.toBeInTheDocument();
});
