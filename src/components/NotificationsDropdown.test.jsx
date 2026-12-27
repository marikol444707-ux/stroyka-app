import { readFileSync } from 'fs';
import path from 'path';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import NotificationsDropdown, { mobileNotificationVars, notificationPanelFrame } from './NotificationsDropdown';

const panelCss = readFileSync(path.join(__dirname, 'NotificationsDropdown.css'), 'utf8');

const theme = {
  bg: '#f8fafc',
  bgWhite: '#ffffff',
  bgGray: '#f1f5f9',
  border: '#e2e8f0',
  text: '#0f172a',
  textSec: '#64748b',
  textMuted: '#94a3b8',
  accentLight: '#fff7ed',
  success: '#10b981',
  danger: '#ef4444',
};

const longText = 'ПоставкаКабеляВВГнг' + 'НаОбъектСевер'.repeat(12);

function renderDropdown(props = {}) {
  return render(
    <NotificationsDropdown
      showNotifications
      toggleNotifications={jest.fn()}
      unreadNotifications={2}
      C={theme}
      btnG={{}}
      btnO={{}}
      myNotifications={(items) => items}
      notifications={[{ id: 1, text: longText, time: 'сегодня 09:41', read: false }]}
      markMyNotificationsRead={jest.fn()}
      closeNotifications={jest.fn()}
      navigateTo={jest.fn()}
      setShowNotifications={jest.fn()}
      setNotifications={jest.fn()}
      user={{}}
      setUser={jest.fn()}
      API="/api"
      {...props}
    />,
  );
}

describe('notification panel geometry', () => {
  it('opens below the header, above the bottom bar, and inside the visual viewport', () => {
    const frame = notificationPanelFrame({
      headerBottom: 168,
      anchorBottom: 150,
      offsetTop: 0,
      offsetLeft: 0,
      viewportWidth: 390,
      viewportHeight: 844,
      obstacleTop: 760,
    });

    expect(frame.top).toBe(176);
    expect(frame.aboveObstacle).toBe(true);
    expect(frame.maxHeight).toBe(572);
    expect(frame.viewportWidth).toBe(390);

    const vars = mobileNotificationVars(frame);
    expect(vars['--notification-viewport']).toBe('390px');
    expect(vars['--notification-offset-left']).toBe('0px');
    expect(vars['--notification-top']).toBe('176px');
    expect(vars['--notification-max-height']).toBe('572px');
    expect(panelCss).toContain('.notification-panel-mobile');
    expect(panelCss).toContain('max(12px, var(--safe-left, 0px))');
    expect(panelCss).toContain('max(12px, var(--safe-right, 0px))');
    expect(panelCss).toContain('var(--notification-viewport, 100vw) - 24px');
    expect(panelCss).toContain('var(--notification-offset-left, 0px) + 12px');
    expect(panelCss).toContain('var(--safe-bottom, 0px)');
    expect(panelCss).toContain('overflow-y: hidden');
  });

  it('keeps the home-indicator inset when no bottom bar is in the way and shifts with the visual viewport', () => {
    const frame = notificationPanelFrame({
      headerBottom: 120,
      anchorBottom: 100,
      offsetTop: 47,
      offsetLeft: 8,
      viewportWidth: 390,
      viewportHeight: 700,
      obstacleTop: 20,
    });

    expect(frame.top).toBe(175);
    expect(frame.aboveObstacle).toBe(false);
    expect(frame.maxHeight).toBe(560);
    const vars = mobileNotificationVars(frame);
    expect(vars['--notification-offset-left']).toBe('8px');
    expect(vars['--notification-max-height']).toBe('calc(560px - var(--safe-bottom, 0px))');
  });
});

describe('NotificationsDropdown', () => {
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  let rectSpy;

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 900 });
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    rectSpy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function mockRect() {
      if (this.classList?.contains('app-header-bar') || this.classList?.contains('safe-sticky-header')) {
        return { top: 47, bottom: 180, left: 0, right: 390, width: 390, height: 133, x: 0, y: 47, toJSON() { return this; } };
      }
      if (this.classList?.contains('mobile-bottom-nav') || this.classList?.contains('master-cabinet-nav')) {
        return { top: 760, bottom: 844, left: 0, right: 390, width: 390, height: 84, x: 0, y: 760, toJSON() { return this; } };
      }
      return { top: 130, bottom: 166, left: 340, right: 378, width: 38, height: 36, x: 340, y: 130, toJSON() { return this; } };
    });
  });

  afterEach(() => {
    rectSpy.mockRestore();
    HTMLElement.prototype.getBoundingClientRect = originalRect;
  });

  // The sheet is portaled and sized with measured CSS variables, which have no accessible role.
  /* eslint-disable testing-library/no-node-access, testing-library/no-container */
  it('keeps the desktop menu anchored to the bell', () => {
    const { container } = renderDropdown({ isMobile: false, dropdownWidth: '300px', dropdownRight: 4 });
    const panel = document.querySelector('[data-notification-panel]');

    expect(panel.style.position).toBe('absolute');
    expect(panel.style.top).toBe('calc(100% + 8px)');
    expect(panel.style.width).toBe('300px');
    expect(panel.style.right).toBe('4px');
    expect(panel.style.maxHeight).toBe('420px');
    expect(panel.parentElement).toBe(container.querySelector('[data-notification-root]'));
    expect(screen.getByText('Уведомления').style.whiteSpace).toBe('nowrap');
  });

  it('fits an open phone panel under the header with wrapping text', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 844 });
    window.visualViewport = undefined;

    render(
      <div>
        <header className="app-header-bar" style={{ overflow: 'hidden', width: '390px' }}>
          <NotificationsDropdown
            showNotifications
            isMobile
            showVkConnect
            toggleNotifications={jest.fn()}
            unreadNotifications={2}
            C={theme}
            btnG={{}}
            btnO={{}}
            myNotifications={(items) => items}
            notifications={[{ id: 7, text: longText, time: 'сегодня 09:41', read: false }]}
            markMyNotificationsRead={jest.fn()}
            closeNotifications={jest.fn()}
            user={{}}
            setUser={jest.fn()}
            API="/api"
          />
        </header>
        <div className="mobile-bottom-nav" />
      </div>,
    );

    const panel = document.querySelector('[data-notification-panel]');
    const expected = notificationPanelFrame({
      headerBottom: 180,
      anchorBottom: 166,
      offsetTop: 0,
      offsetLeft: 0,
      viewportWidth: 390,
      viewportHeight: 844,
      obstacleTop: 760,
    });

    expect(panel.parentElement).toBe(document.body);
    expect(panel).toHaveAttribute('data-notification-root', '1');
    expect(panel.className).toContain('notification-panel-mobile');
    expect(panel.style.position).toBe('fixed');
    expect(panel.style.display).toBe('flex');
    expect(expected.top).toBeGreaterThan(180);
    expect(panel.style.getPropertyValue('--notification-top')).toBe(`${expected.top}px`);
    expect(panel.style.getPropertyValue('--notification-viewport')).toBe('390px');
    expect(panel.style.getPropertyValue('--notification-offset-left')).toBe('0px');
    expect(panel.style.getPropertyValue('--notification-max-height')).toBe(`${expected.maxHeight}px`);
    expect(panel.style.overflowY).toBe('hidden');
    expect(document.querySelector('[data-notification-list]').style.overflowY).toBe('auto');
    expect(screen.getByText(longText).style.overflowWrap).toBe('anywhere');
    expect(screen.getByText(longText).style.whiteSpace).toBe('normal');
    expect(screen.getByRole('button', { name: 'Прочитать все' }).style.whiteSpace).toBe('normal');
    expect(screen.getByRole('button', { name: 'Подключить ВК' }).style.width).toBe('100%');
    expect(screen.getByRole('button', { name: 'Подключить ВК' }).style.maxWidth).toBe('100%');
  });
  it('прокручивает всю панель при нехватке высоты для списка под шапкой', () => {
    window.innerWidth = 568;
    window.innerHeight = 320;
    window.visualViewport = undefined;
    renderDropdown({isMobile:true, showVkConnect:true});
    const panel = document.querySelector('[data-notification-panel]');
    const list = document.querySelector('[data-notification-list]');
    const bell = screen.getByRole('button', {name: /Уведомления, непрочитанных/});
    expect(bell).toHaveAttribute('aria-controls', panel.id);
    expect(panel.style.overflowY).toBe('auto');
    expect(list.style.overflowY).toBe('');
    expect(screen.getByText(longText).compareDocumentPosition(screen.getByRole('button', {name:'Подключить ВК'}))
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    window.innerHeight = 810;
    fireEvent(window, new Event('resize'));
    expect(panel.style.overflowY).toBe('hidden');
    expect(list.style.overflowY).toBe('auto');
  });
  /* eslint-enable testing-library/no-node-access, testing-library/no-container */
});

it('opens the exact procurement action instead of the generic supply screen', () => {
  const navigateTo = jest.fn();
  const task = {id:'supply-task:4:889:снабженец', type:'supply', supplyRequestId:889,
    supplyTaskTab:'approved', text:'Заявка №889 — запросить КП'};
  renderDropdown({navigateTo, getNotifPage:() => 'supply', notifications:[task]});
  fireEvent.click(screen.getByText(task.text));
  expect(navigateTo).toHaveBeenCalledWith('supply', task);
});

it('opens an author decision and stores its read ID without copying the message', () => {
  const navigateTo = jest.fn();
  const setNotifications = jest.fn();
  const decision = {id: 'supply-decision:4:5:889:Отклонена', type: 'supply', supplyDecision: true,
    supplyRequestId: 889, supplyTaskTab: 'mine', text: 'Ваша заявка №889 · Отклонена'};
  renderDropdown({navigateTo, getNotifPage: () => 'supply', notifications: [],
    myNotifications: () => [decision], setNotifications});
  fireEvent.click(screen.getByText(decision.text));
  expect(navigateTo).toHaveBeenCalledWith('supply', decision);
  expect(setNotifications).toHaveBeenCalledWith([{id: decision.id, supplyDecisionRead: true, read: true}]);
});

test('hides notifications from the previous company after the active company changes', () => {
  const previous = {id: 'assignment:3:11', type: 'assignment', companyId: 3, text: 'Поручение старой компании'};
  const next = {id: 'assignment:8:22', type: 'assignment', companyId: 8, text: 'Поручение новой компании'};
  const {rerender} = renderDropdown({companyId: 3, notifications: [previous, next], user: {id: 7, companyId: 3}});
  expect(screen.getByText(previous.text)).toBeInTheDocument();
  expect(screen.queryByText(next.text)).toBeNull();
  rerender(
    <NotificationsDropdown
      showNotifications
      toggleNotifications={jest.fn()}
      unreadNotifications={1}
      C={theme}
      btnG={{}}
      btnO={{}}
      myNotifications={(items) => items}
      notifications={[previous, next]}
      markMyNotificationsRead={jest.fn()}
      closeNotifications={jest.fn()}
      navigateTo={jest.fn()}
      setShowNotifications={jest.fn()}
      setNotifications={jest.fn()}
      user={{id: 7, companyId: 8}}
      setUser={jest.fn()}
      API="/api"
      companyId={8}
    />,
  );
  expect(screen.queryByText(previous.text)).toBeNull();
  expect(screen.getByText(next.text)).toBeInTheDocument();
});

test('clicking a hidden work review passes its project and revision to navigation', () => {
  const navigateTo = jest.fn();
  const item = {id: 'aosr:4:17:6:rev', type: 'work', hiddenActId: 6, projectId: 17, text: 'АОСР ждёт согласования'};
  renderDropdown({navigateTo, notifications: [item], getNotifPage: () => 'projects'});
  fireEvent.click(screen.getByText(item.text));
  expect(navigateTo).toHaveBeenCalledWith('projects', item);
});

describe.each([false, true])('навигация по уведомлениям, телефон %s', isMobile => {
  const item = {id: 'notice-1', type: 'supply', companyId: 7, text: 'Поставка №5', time: '09:30'};

  function Panel({items = [item], navigateTo, setNotifications}) {
    const [open, setOpen] = React.useState(false);
    return <NotificationsDropdown C={theme} user={{id: 3, companyId: 7}} isMobile={isMobile}
      showNotifications={open} toggleNotifications={() => setOpen(!open)}
      closeNotifications={() => setOpen(false)} setShowNotifications={setOpen}
      notifications={items} myNotifications={items} setNotifications={setNotifications}
      getNotifPage={type => type} navigateTo={navigateTo}/>;
  }

  it('даёт фокус панели и возвращает его к колокольчику по Escape без отметки о чтении', () => {
    const update = jest.fn();
    const navigate = jest.fn();
    render(<Panel setNotifications={update} navigateTo={navigate}/>);
    const bell = screen.getByRole('button', {name: 'Уведомления'});
    fireEvent.click(bell, {detail: 0});
    expect(screen.getByRole('button', {name: 'Свернуть'})).toHaveFocus();
    const row = screen.getByRole('button', {name: /Поставка №5/});
    row.focus();
    fireEvent.keyDown(row, {key: 'Escape'});
    expect(bell).toHaveFocus();
    expect(bell).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(item.text)).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('показывает кнопку только для выбранной компании, открывает и отмечает один раз', () => {
    const update = jest.fn();
    const navigate = jest.fn();
    const other = {...item, companyId: 8, id: 'notice-2', text: 'Другая поставка'};
    render(<Panel items={[other, item]} setNotifications={update} navigateTo={navigate}/>);
    fireEvent.click(screen.getByRole('button', {name: 'Уведомления'}), {detail: 1});
    expect(screen.queryByText(other.text)).toBeNull();
    const row = screen.getByRole('button', {name: /Поставка №5/});
    expect(row).toHaveAttribute('type', 'button');
    fireEvent.click(row);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('supply', item);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith([other, {...item, read: true}]);
    expect(screen.queryByText(item.text)).toBeNull();
  });

  it('возвращает фокус при закрытии пустой панели', () => {
    render(<Panel items={[]}/>);
    const bell = screen.getByRole('button', {name:'Уведомления'});
    fireEvent.click(bell);
    expect(screen.getByText('Нет уведомлений')).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Свернуть'}));
    expect(bell).toHaveFocus();
    expect(bell).toHaveAttribute('aria-expanded', 'false');
  });
});
