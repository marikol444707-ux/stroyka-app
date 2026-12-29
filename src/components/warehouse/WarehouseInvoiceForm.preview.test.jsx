import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { WarehouseInvoiceForm } from './WarehouseInvoicesParts';

test('a PDF original is a link, and a rejected save stays on the form', () => {
  render(
    <WarehouseInvoiceForm
      user={{ name: 'Кладовщик' }}
      newInvoice={{
        number: '16',
        date: '2026-12-12',
        vat: 'Без НДС',
        location: 'Основной склад',
        photos: ['/tenant-files/16/content'],
        photoKinds: ['pdf'],
        items: [],
        saveError: 'Для приёмки нужен проверенный оригинал',
      }}
      setNewInvoice={jest.fn()}
      suppliers={[]}
      projects={[]}
      materialEstimates={[]}
      getProjectWorkPackageOptions={() => []}
      getProjectEstimateWorkOptions={() => []}
      invoiceItems={[{name:'Материал', quantity:2, unit:'шт', shortage:'0.5', defective:'0.5'}]}
      invoiceTotal={0}
      draftEstimateControl={[]}
      draftControlIssues={[]}
      saveInvoiceNew={jest.fn()}
      uploadPhoto={jest.fn()}
      fileSrc={url => url}
      setShowForm={jest.fn()}
      setShowPhotoModal={jest.fn()}
      setSverkaModal={jest.fn()}
      buildEstimateReconciliationReport={jest.fn()}
      renderControlBadge={() => null}
      C={{ text: '#111', textSec: '#444', danger: '#b00', border: '#ddd', bg: '#fff', info: '#06c', infoLight: '#eef', infoBorder: '#cce', success: '#080', successLight: '#efe', successBorder: '#cec' }}
      card={{}}
      inp={{}}
      btnO={{}}
      btnG={{}}
      btnB={{}}
      btnR={{}}
      VAT_OPTIONS={['Без НДС']}
      UNITS={['шт']}
      MATERIAL_CATEGORIES={['Прочее']}
    />,
  );

  expect(screen.getByLabelText('Недостача 1')).toHaveValue(0.5);
  expect(screen.getByLabelText('Брак 1')).toHaveValue(0.5);
  expect(screen.getByText('К приёмке 1 шт')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'PDF' })).toHaveAttribute('href', '/tenant-files/16/content');
  expect(document.querySelector('img')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('проверенный оригинал');
  expect(screen.getByText(/загрузите оригинал/i)).toBeInTheDocument();
});


test('manual receipt requires a complete valid date before the save action', async () => {
  const submitted=jest.fn();
  function Form() {
    const [invoice,setInvoice]=React.useState({number:'16',date:'2026-12-12',vat:'Без НДС',location:'Основной склад',photos:[],items:[]});
    return <WarehouseInvoiceForm user={{name:'Кладовщик'}} newInvoice={invoice} setNewInvoice={setInvoice}
      suppliers={[]} projects={[]} materialEstimates={[]} invoiceItems={[]} invoiceTotal={0}
      draftEstimateControl={[]} draftControlIssues={[]} saveInvoiceNew={()=>{submitted(invoice.date); return Promise.resolve(true);}}
      getProjectWorkPackageOptions={()=>[]} getProjectEstimateWorkOptions={()=>[]} uploadPhoto={jest.fn()}
      fileSrc={url=>url} setShowForm={jest.fn()} setShowPhotoModal={jest.fn()} setSverkaModal={jest.fn()}
      buildEstimateReconciliationReport={jest.fn()} renderControlBadge={()=>null} C={{}} card={{}} inp={{}} btnO={{}} btnG={{}} btnB={{}} btnR={{}}
      VAT_OPTIONS={['Без НДС']} UNITS={['шт']} MATERIAL_CATEGORIES={[]}/>;
  }
  render(<Form/>);
  const field=screen.getByLabelText('Дата накладной');
  const save=screen.getByRole('button',{name:'Сохранить и оприходовать'});
  expect(field).toHaveValue('12.12.2026');
  fireEvent.change(field,{target:{value:'29.02.2026'}});
  expect(save).toBeDisabled();
  fireEvent.click(save);
  expect(submitted).not.toHaveBeenCalled();
  fireEvent.change(field,{target:{value:'29022028'}});
  expect(field).toHaveValue('29.02.2028');
  expect(save).toBeEnabled();
  await require('@testing-library/react').act(async()=>fireEvent.click(save));
  expect(submitted).toHaveBeenCalledWith('2028-02-29');
});
