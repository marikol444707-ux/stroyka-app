import React from 'react';
import {RecordFocus} from '../features/navigation/RecordFocus';
import { fireEvent, render, screen } from '@testing-library/react';
import WarehouseObjectsPanel from './WarehouseObjectsPanel';

test.each([
  ['прораб', undefined],
  ['главный_инженер', undefined],
  ['директор', 'прораб'],
])('materials by object hide money for account %s with membership %s', (role, selectedRole) => {
  render(
    <WarehouseObjectsPanel
      C={{ text: '#111', textSec: '#666', textMuted: '#999' }}
      card={{}}
      user={{ role }}
      companyContext={{ selectedCompany: { role: selectedRole } }}
      projects={[{ id: 1, companyId: 2, name: 'QA · Штукатурка' }]}
      visibleActiveProjects={rows => rows}
      materials={[{ id: 3, project: 'QA · Штукатурка', name: 'Гипс', quantity: 1, price: 200 }]}
      materialsPage={{}}
      newTransfer={{}}
      renderMaterialReconciliationPanel={() => null}
    />,
  );
  expect(screen.getByText('Материалы по объектам')).toBeInTheDocument();
  expect(screen.getByText(/1 загруж\. позиций/)).toBeInTheDocument();
  expect(screen.queryByText(/₽/)).toBeNull();
});

test('object remainder Excel export shows sheet materials in лист and keeps liquids in л', () => {
  const exportToExcel = jest.fn();
  render(
    <WarehouseObjectsPanel
      C={{ text: '#111', textSec: '#666', textMuted: '#999' }}
      card={{}}
      user={{ role: 'директор' }}
      projects={[{ id: 1, companyId: 2, name: 'Школа №14' }]}
      visibleActiveProjects={rows => rows}
      selectedWarehouseProject="Школа №14"
      setSelectedWarehouseProject={() => {}}
      materials={[
        { id: 3, companyId: 2, project: 'Школа №14', name: 'Гипсокартон', quantity: 10, unit: 'лист', price: 200 },
        { id: 4, companyId: 2, project: 'Школа №14', name: 'Гипсокартон', quantity: 0, unit: 'л', price: 0 },
        { id: 5, companyId: 2, project: 'Школа №14', name: 'Грунтовка', quantity: 2, unit: 'л', price: 50 },
      ]}
      materialsPage={{}}
      newTransfer={{}}
      exportToExcel={exportToExcel}
      renderMaterialReconciliationPanel={() => null}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Excel/ }));
  expect(exportToExcel).toHaveBeenCalledTimes(1);
  const [rows] = exportToExcel.mock.calls[0];
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ Наименование: 'Гипсокартон', Количество: 10, Единица: 'лист' }),
    expect.objectContaining({ Наименование: 'Гипсокартон', Количество: 0, Единица: 'лист' }),
    expect.objectContaining({ Наименование: 'Грунтовка', Количество: 2, Единица: 'л' }),
  ]));
  expect(rows.find(row => row.Количество === 0).Единица).not.toBe('л');
});

test('object stock table shows the zero gypsum row in лист and keeps liquids in л', () => {
  render(
    <WarehouseObjectsPanel
      C={{ text: '#111', textSec: '#666', textMuted: '#999' }}
      card={{}}
      tbl={{}}
      tblH={{}}
      tblC={{}}
      user={{ role: 'директор' }}
      projects={[{ id: 1, companyId: 2, name: 'Школа №14' }]}
      visibleActiveProjects={rows => rows}
      selectedWarehouseProject="Школа №14"
      setSelectedWarehouseProject={() => {}}
      materials={[
        { id: 3, companyId: 2, project: 'Школа №14', name: 'Гипсокартон', quantity: 10, unit: 'лист', price: 200 },
        { id: 4, companyId: 2, project: 'Школа №14', name: 'Гипсокартон', quantity: 0, unit: 'л', price: 0 },
        { id: 5, companyId: 2, project: 'Школа №14', name: 'Грунтовка', quantity: 2, unit: 'л', price: 50 },
      ]}
      materialsPage={{}}
      newTransfer={{}}
      renderMaterialReconciliationPanel={() => null}
    />,
  );
  expect(screen.getByText('0 лист')).toBeInTheDocument();
  expect(screen.getByText('10 лист')).toBeInTheDocument();
  expect(screen.getByText('2 л')).toBeInTheDocument();
  expect(screen.queryByText('0 л')).toBeNull();
});

test('director materials by object keep the sum', () => {
  render(
    <WarehouseObjectsPanel
      C={{ text: '#111', textSec: '#666', textMuted: '#999' }}
      card={{}}
      user={{ role: 'директор' }}
      projects={[{ id: 1, companyId: 2, name: 'QA · Штукатурка' }]}
      visibleActiveProjects={rows => rows}
      materials={[{ id: 3, project: 'QA · Штукатурка', name: 'Гипс', quantity: 1, price: 200 }]}
      materialsPage={{}}
      newTransfer={{}}
      renderMaterialReconciliationPanel={() => null}
    />,
  );
  expect(screen.getByText(/200,00 ₽/)).toBeInTheDocument();
});

describe('переход из общего поиска к материалу', () => {
  const projects = [{id:5, companyId:2, name:'Север'}, {id:6, companyId:2, name:'Юг'}];
  const hit = {recordType:'material', id:501, companyId:2, userId:10};
  const item = {id:501, companyId:2, name:'Кабель', project:'Север', quantity:27, unit:'м', price:123};
  function Stock({intent=hit, rows=[item], visible=projects, isMobile=false, loadMaterialsPage, showTransferForm=false}) {
    const [project, select] = React.useState(showTransferForm ? 'Север' : null);
    const [draft, setDraft] = React.useState({notes:''});
    const [focus, setFocus] = React.useState(intent);
    return <RecordFocus.Provider value={[focus, setFocus]}>
      <WarehouseObjectsPanel C={{}} isMobile={isMobile} user={{id:10, role:'прораб'}}
        companyContext={{mode:'company', selectedCompanyId:2, selectedCompany:{role:'прораб'}}}
        projects={projects} visibleActiveProjects={()=>visible} selectedWarehouseProject={project}
        setSelectedWarehouseProject={select} materials={rows} loadMaterialsPage={loadMaterialsPage} showTransferForm={showTransferForm} newTransfer={draft} setNewTransfer={setDraft}
        renderMaterialReconciliationPanel={()=>null}/>
      {showTransferForm && <button onClick={()=>setFocus({recordType:'warehouse_transfer_notice'})}>Показать подсказку</button>}
      <button onClick={()=>{select(null); setFocus({...intent});}}>Повторить</button>
      <button onClick={()=>setFocus({...intent,id:502})}>Другой объект</button>
    </RecordFocus.Provider>;
  }

  test.each([true, false])('выбирает точный ID за пределами первой страницы, компактный режим %s', isMobile => {
    const rows = Array.from({length:190}, (_, i)=>({...item, id:i+1, quantity:5}));
    render(<Stock isMobile={isMobile} rows={[...rows, {...item, id:500, project:'Юг'}, item]}/>);
    expect(document.activeElement).toHaveTextContent('27');
    expect(screen.queryByText(/₽/)).toBeNull();
    expect(screen.getByText('Север')).toBeVisible();
    expect(screen.queryByText('Юг')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText(/Поиск по складу объекта/), {target:{value:'труба'}});
    expect(screen.queryByText('Кабель')).toBeNull();
    fireEvent.click(screen.getByText('Повторить'));
    expect(document.activeElement).toHaveTextContent('27');
    fireEvent.click(screen.getByText('Назад'));
    expect(screen.getByText('Материалы по объектам')).toBeVisible();
  });

  test.each([
    {rows:[{...item, companyId:3}]},
    {rows:[item, {...item, project:'Юг'}]},
    {visible:[projects[1]]},
    {visible:[...projects, {...projects[0], id:15}]},
    {rows:[{...item, projectId:6}]},
  ])('не подменяет связь совпадением названия или соседней записью %#', props => {
    render(<Stock {...props}/>);
    expect(screen.getByText('Материалы по объектам')).toBeVisible();
    expect(screen.getByText(/Позиция не найдена/)).toHaveFocus();
    expect(screen.queryByText('Кабель')).toBeNull();
  });

  test('повторный переход меняет объект, без возврата к предыдущей позиции', () => {
    render(<Stock rows={[item, {...item, id:502, project:'Юг', quantity:56}]}/>);
    fireEvent.click(screen.getByText('Другой объект'));
    expect(document.activeElement).toHaveTextContent('56');
    expect(screen.getByText('Юг')).toBeVisible();
    expect(screen.queryByText('Север')).toBeNull();
  });

  test('запрашивает отсутствующую позицию один раз и сверяет ID после загрузки', () => {
    const load = jest.fn();
    const intent = {...hit, projectHint:'Север', title:'Кабель'};
    const stock = rows => <Stock {...{intent, rows}} loadMaterialsPage={load}/>;
    const view = render(stock([]));
    expect(load).toHaveBeenCalledWith({projectName:'Север', search:'Кабель', offset:0});
    view.rerender(stock([{...item, id:99}]));
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Кабель')).toBeNull();
    view.rerender(stock([item]));
    expect(document.activeElement).toHaveTextContent('27');
  });

  test('не запрашивает склад, которого нет в доступном списке', () => {
    const load = jest.fn();
    render(<Stock rows={[]} intent={{...hit, projectHint:'Скрытый', title:'Кабель'}} loadMaterialsPage={load}/>);
    expect(load).not.toHaveBeenCalled();
  });

  test('подсказка сохраняет выбранный склад и примечание до закрытия формы', async () => {
    const original = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ok:true, json:async () => []});
    try {
      const stock = open => <Stock showTransferForm={open} intent={null} rows={[]}/>;
      const view = render(stock(true));
      await screen.findByText(/Нет доступных исполнителей/);
      fireEvent.change(screen.getByPlaceholderText('Примечание'), {target:{value:'Черновик'}});
      fireEvent.click(screen.getByText('Показать подсказку'));
      expect(screen.getByText(/завершите или закройте передачу/)).toBeVisible();
      expect(screen.getByText(/Передать материал — Север/)).toBeVisible();
      expect(screen.getByPlaceholderText('Примечание')).toHaveValue('Черновик');
      view.rerender(stock(false));
      view.rerender(stock(true));
      await screen.findByText(/Нет доступных исполнителей/);
      expect(screen.queryByText(/завершите или закройте передачу/)).toBeNull();
    } finally {
      global.fetch = original;
    }
  });

  test('после загрузки остатков открывает точную строку', () => {
    const view = render(<Stock rows={[]}/>);
    view.rerender(<Stock rows={[item]}/>);
    expect(document.activeElement).toHaveTextContent('27');
  });

  test.each([{...hit, companyId:3}, {...hit, userId:11}, {...hit,recordType:'tool'}])(
    'игнорирует чужой переход %j', intent => {
      render(<Stock intent={intent}/>);
      expect(screen.getByText('Материалы по объектам')).toBeVisible();
      expect(screen.queryByText(/Позиция не найдена/)).toBeNull();
    });
});
