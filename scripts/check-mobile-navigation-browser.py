#!/usr/bin/env python3
"""Check the built authenticated mobile UI, with synthetic read-only API responses.

Usage: npm run build; python scripts/check-mobile-navigation-browser.py --chromium /path/to/chromium
No connection to production, login credentials, or data writes are used.
"""
import argparse
import functools
import http.server
import json
import threading
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

USER = {'id': 42, 'name': 'Учебный директор', 'role': 'директор', 'companyId': 7}
COMPANY = {'companyId': 7, 'name': 'Учебная компания', 'role': 'директор', 'paymentStatus': 'active', 'active': True}
PROJECTS = [{'id': i, 'companyId': 7, 'name': f'Учебный объект {i}', 'client': 'Учебный заказчик',
             'status': 'В работе', 'budget': 8448000, 'archived': False} for i in range(1, 21)]


def mock_api(route):
    url = urlsplit(route.request.url)
    if url.hostname not in ('localhost', '127.0.0.1'):
        return route.abort()
    if route.request.resource_type not in ('fetch', 'xhr'):
        return route.continue_()
    if route.request.method != 'GET':
        return route.fulfill(status=405, json={'detail': 'Read-only fixture'})
    body = {
        '/users/company-context': {'defaultCompanyId': 7, 'companies': [COMPANY]},
        '/auth/session': USER,
        '/users/me': USER,
        '/projects': PROJECTS,
        '/expenses': [{'id': 1, 'companyId': 7, 'projectId': 1, 'projectName': 'Учебный объект 1', 'category': 'other', 'amount': 8506189.82, 'status': 'Подтверждено'}],
        '/company/requisites': {'companyId': 7, 'name': COMPANY['name']},
        '/company/ai-feature': {'enabled': False},
    }.get(url.path, [])
    route.fulfill(status=200, json=body)


class BuildHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if urlsplit(self.path).path == '/app':
            self.path = '/index.html'
        super().do_GET()

    def log_message(self, *_):
        pass


def frame(page):
    return page.evaluate('''() => {
      const nav = document.querySelector('.mobile-bottom-nav');
      const scroll = document.querySelector('.app-scroll-content');
      const a = nav.getBoundingClientRect(), b = scroll.getBoundingClientRect();
      const v = window.visualViewport;
      return {navTop:a.top,navBottom:a.bottom,scrollBottom:b.bottom,
        height:v ? v.height : innerHeight,offset:v ? v.offsetTop : 0,
        scrollTop:scroll.scrollTop, maxScroll:scroll.scrollHeight-scroll.clientHeight,
        pageY:window.scrollY, position:getComputedStyle(nav).position,
        safePadding:parseFloat(getComputedStyle(nav).paddingBottom),
        viewportWidth:document.documentElement.clientWidth, documentWidth:document.documentElement.scrollWidth};
    }''')


def assert_anchored(page):
    f = frame(page)
    assert f['position'] == 'relative', f
    assert abs(f['navBottom'] - (f['height'] + f['offset'])) <= 1, f
    assert abs(f['navTop'] - f['scrollBottom']) <= 1, f
    assert f['pageY'] == 0, f
    assert f['documentWidth'] <= f['viewportWidth'] + 1, f
    return f


def scroll_check(page, name):
    start = assert_anchored(page)
    assert start['maxScroll'] > 100, (name, start)
    # Native scroll via wheel, then explicitly hit both boundaries of the actual scroller.
    bounds = page.locator('.app-scroll-content').bounding_box()
    x, y = bounds['x'] + bounds['width'] * .85, bounds['y'] + bounds['height'] * .75
    page.mouse.move(x, y)
    page.wait_for_function('document.querySelector(".app-sidebar").getBoundingClientRect().right <= 1')
    page.mouse.wheel(0, 600)
    page.wait_for_function("document.querySelector('.app-scroll-content').scrollTop > 0")
    for value in (1, 180, 999999, 0):
        page.locator('.app-scroll-content').evaluate('(el, y) => { el.scrollTop = y; }', value)
        current = assert_anchored(page)
        assert abs(current['navTop'] - start['navTop']) <= 1, (name, start, current)
        assert current['scrollTop'] == min(value, current['maxScroll']), (name, current)
    print(f'{name}: menu stays at y={start["navTop"]:.0f}–{start["navBottom"]:.0f}; scroll range {start["maxScroll"]:.0f}px', flush=True)


def check_compact_dashboard(page, width):
    stats = page.locator('.dashboard-stats--compact')
    expect(stats.get_by_role('button', name='Бюджет', exact=False)).to_contain_text('168 960 000,00 ₽')
    expect(stats.get_by_role('button', name='Расходы', exact=False)).to_contain_text('8 506 189,82 ₽')
    dimensions = stats.evaluate("""el => {
        const cards = [...el.querySelectorAll('.dashboard-stats__card')];
        return {height:el.getBoundingClientRect().height, cards:cards.map(c => {
            const r = c.getBoundingClientRect();
            const v = c.querySelector('.dashboard-stats__value');
            return {x:r.x,y:r.y,height:r.height,overflow:c.scrollWidth-c.clientWidth,valueOverflow:v.scrollWidth-v.clientWidth};
        })};
    }""")
    cards = dimensions['cards']
    assert len(cards)==4 and cards[0]['y']==cards[1]['y'] and cards[2]['y']==cards[3]['y'], dimensions
    assert cards[0]['x']==cards[2]['x'] and cards[1]['x']==cards[3]['x'], dimensions
    assert dimensions['height'] <= 260 and all(c['height'] <= 116 and c['overflow'] <= 1 and c['valueOverflow'] <= 1 for c in cards), dimensions
    summary = stats.get_by_text('Что входит в расходы')
    summary.click()
    expect(stats.locator('details')).to_have_attribute('open', '')
    expect(stats.get_by_text('Работы, принятые материалы', exact=False)).to_be_visible()
    summary.click()
    expect(stats.locator('details')).not_to_have_attribute('open', '')
    project = page.locator('.dashboard-project-preview').first
    assert project.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), 'Project preview overflow'
    expect(project.get_by_text('AI: низкий темп', exact=False)).to_have_count(0)
    metrics = project.locator('.dashboard-project-metrics')
    assert len(metrics.evaluate('el => getComputedStyle(el).gridTemplateColumns.split(" ")'))==2
    print(f'Compact dashboard {width}px: {dimensions["height"]:.0f}px summary, card heights {[round(c["height"]) for c in cards]}, exact amounts, expense disclosure, two-column project metrics.', flush=True)


def check(browser, device, width, height, screenshots=None):
    context = browser.new_context(**{**device, 'viewport': {'width':width, 'height':height}}, service_workers='block')
    context.add_init_script('''(user => {
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('darkMode', '1');
    })(%s)''' % json.dumps(USER, ensure_ascii=False))
    context.route('**/*', mock_api)
    page = context.new_page()
    page.set_default_timeout(15000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.mouse.move(width-20, height/2)
    page.goto('http://localhost:8001/app', wait_until='domcontentloaded')
    nav = page.get_by_role('navigation', name='Нижнее меню')
    expect(nav).to_be_visible()
    expect(page.get_by_text('Ключевые объекты')).to_be_visible()
    page.evaluate("document.documentElement.style.setProperty('--safe-bottom','34px')")
    page.wait_for_function("Math.abs(parseFloat(getComputedStyle(document.querySelector('.app-authenticated-shell')).getPropertyValue('--app-mobile-nav-height')) - document.querySelector('.mobile-bottom-nav').getBoundingClientRect().height) <= 1")
    assert assert_anchored(page)['safePadding'] == 42
    page.mouse.move(width-5, height/2)
    page.wait_for_function('document.querySelector(".app-sidebar").getBoundingClientRect().right <= 1')
    check_compact_dashboard(page, width)
    if screenshots:
        page.locator('.app-scroll-content').evaluate('(el) => { el.scrollTop = 0; }')
        page.screenshot(path=str(screenshots / f'dashboard-{width}.png'))
    scroll_check(page, 'Dashboard')
    nav.get_by_role('button',name='Проекты').click()
    expect(nav.get_by_role('button',name='Проекты')).to_have_attribute('aria-current','page')
    expect(page.get_by_text('Учебный объект 1', exact=True).first).to_be_attached()
    scroll_check(page, 'Projects')
    nav.get_by_role('button',name='Ещё').click()
    expect(page.locator('.safe-sheet')).to_be_visible()
    sheet = page.locator('.safe-sheet').bounding_box()
    assert abs(sheet['y'] + sheet['height'] - frame(page)['navTop']) <= 1, (sheet, frame(page))
    nav.get_by_role('button',name='Ещё').click()
    expect(page.locator('.safe-sheet')).to_have_count(0)
    page.set_viewport_size({'width':width,'height':height-130})
    page.wait_for_function("Math.abs(document.querySelector('.mobile-bottom-nav').getBoundingClientRect().bottom - visualViewport.height) <= 1")
    scroll_check(page, 'After viewport resize')
    nav.get_by_role('button',name='Главная').click()
    expect(page.get_by_text('Ключевые объекты')).to_be_visible()
    assert_anchored(page)
    assert not errors, errors
    print('Safe inset, navigation, expanded menu and viewport resize passed.', flush=True)
    # Closing the browser also closes the context (compatible with single-process headless shell).


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--build', type=Path, default=Path(__file__).resolve().parents[1] / 'build')
    parser.add_argument('--chromium', help='Optional installed Chromium executable')
    parser.add_argument('--webkit', action='store_true', help='Use installed Playwright WebKit instead')
    parser.add_argument('--screenshots', type=Path, help='Optional directory for synthetic dashboard screenshots')
    parser.add_argument('--chromium-arg', action='append', default=[])
    args = parser.parse_args()
    if not (args.build / 'index.html').is_file():
        parser.error('Build the frontend first')
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 8001), functools.partial(BuildHandler, directory=str(args.build)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            device = playwright.devices['iPhone 14 Pro']
            for width, height in ((320,640), (390,844), (440,956)):
                engine = playwright.webkit if args.webkit else playwright.chromium
                options = {} if args.webkit else {'args':args.chromium_arg}
                if args.chromium:
                    options['executable_path'] = args.chromium
                browser = engine.launch(headless=True, **options)
                try:
                    check(browser,device,width,height,args.screenshots)
                finally:
                    browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
