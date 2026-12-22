import {render, screen, fireEvent} from '@testing-library/react';
import ProjectTabsNav from './ProjectTabsNav';
import {createQuickActionHandlers} from '../features/quick-actions/quickActionHandlers';
import {QUICK_ACTION_IDS} from '../features/quick-actions/quickActionRegistry';
import {btnB,btnG,btnGr,btnO,btnR} from '../constants/uiTheme';

test('активная группа сохраняет выбранный раздел',()=>{
  const change=jest.fn();
  render(<ProjectTabsNav role="директор" activeProjectTab="Гарантия" C={{}} setActiveProjectTab={change} setActiveTabGroup={change}/>);
  fireEvent.click(screen.getByRole('button',{name:'Документы'}));
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'Гарантия'})).toHaveAttribute('aria-pressed','true');
  fireEvent.click(screen.getByRole('button',{name:'Объект'}));
  expect(change).toHaveBeenLastCalledWith('Общее');
});

test.each([[[], ''],[[{name:'Дом'}],'Дом'],[[{name:'А'},{name:'Б'}],'']])('Передача открывается сразу для %j',async(projects,project)=>{
  const show=jest.fn(),select=jest.fn(),draft=jest.fn(),open=jest.fn();
  const actions=createQuickActionHandlers({projects,setShowTransferForm:show,setSelectedWarehouseProject:select,setNewTransfer:draft,navigateTo:open});
  await actions[QUICK_ACTION_IDS.TRANSFER_MATERIAL]();
  expect(open).toHaveBeenCalledWith('warehouse');
  expect(show).toHaveBeenCalledWith(true);
  expect(select).toHaveBeenCalledWith(project);
  expect(draft.mock.calls[0][0].items).toEqual([]);
});

test.each([btnB,btnG,btnGr,btnO,btnR])('Одинаковая геометрия действий %#',style=>{
  expect(style).toMatchObject({minHeight:'40px',boxSizing:'border-box',lineHeight:1.35,alignItems:'center',gap:'8px'});
  expect(style.border).toMatch(/^1.5px solid/);
});
