"""Offline Studio settings: real UI, fake Google status and in-memory settings only."""
import subprocess
from playwright.sync_api import sync_playwright, expect
from workspace_layout import HERE, load


def exercise(browser, bundle, width):
    page = browser.new_page(service_workers='block', reduced_motion='reduce', viewport={'width': width, 'height': 800})
    page.set_default_timeout(12000)
    errors = []
    page.on('pageerror', lambda e: (print(e), errors.append(str(e))))
    page.route('**/*', lambda r: r.fulfill(content_type='text/html', body='<!doctype html><meta charset="utf-8"><div id="root"></div>')
               if r.request.resource_type == 'document' else r.abort())
    page.route('**/brand/cecortex-logo.svg', lambda r: r.fulfill(content_type='image/svg+xml',
               path=str(HERE.parents[1]/'public/brand/cecortex-logo.svg')))
    page.add_init_script("Object.defineProperty(navigator,'mediaDevices',{value:undefined})")

    def open_panel(connected=True):
        load(page, bundle, "?mock-google=" + ("on" if connected else "off"))
        page.evaluate('''() => {
          window.extra = []; window.posts = [];
          window.fetch = async (url, options = {}) => {
            const path = url.split('?')[0];
            if (path !== '/api/connections/settings') { extra.push(path); return new Response(null,{status:503}); }
            let value = JSON.parse(localStorage.getItem('test-autos') || 'null') || {sendEmail:false,addEvent:false,saveDraft:false};
            if (options.method === 'POST') {
              const body=JSON.parse(options.body); posts.push(body);
              if (window.fail) return new Response(null,{status:503});
              await new Promise(resolve => setTimeout(resolve,90));
              Object.assign(value,body.autoActions); localStorage.setItem('test-autos', JSON.stringify(value));
            }
            return Response.json({autoActions:value});
          };
        }''')
        field = page.locator('.conv-input')
        field.fill('/connections')
        field.press('Enter')
        page.get_by_text('When Cece acts', exact=True).wait_for()

    def button(name):
        return page.get_by_role('button', name=name, exact=True)

    brave = button('Brave mode')
    manual = button('Review first')
    open_panel()
    expect(manual).to_have_attribute('aria-pressed', 'true', timeout=2500)
    brave.evaluate('el => el.scrollIntoView({block:"center"})')
    expect(brave).to_be_in_viewport(ratio=0.98, timeout=1500)
    visible = brave.evaluate("""el => {
      const desk = el.closest('.studio-desk').getBoundingClientRect();
      const body = el.closest('.studio-desk-body');
      const room = getComputedStyle(body).overflowY === 'visible' ? desk.height : body.clientHeight;
      const help = el.closest('.connection-row').querySelector('p').offsetHeight;
      return {room, needed:help + el.offsetHeight + 24};
    }""")
    assert visible['room'] >= visible['needed'], visible
    brave.dblclick()

    expect(brave).to_have_attribute('aria-pressed', 'true')
    assert page.evaluate('posts') == [{'tenantId':'studio','autoActions':{'sendEmail':False,'saveDraft':True,'addEvent':True}}]
    assert not page.evaluate('extra'), page.evaluate('extra')
    open_panel()
    expect(brave).to_have_attribute('aria-pressed','true')
    assert brave.evaluate('el => {const box=el.closest(".connection-row");return box.scrollWidth<=box.clientWidth}')
    page.evaluate('window.fail=true')
    manual.click()
    page.get_by_text('That could not be saved.',exact=False).wait_for()
    expect(brave).to_have_attribute('aria-pressed','true')
    page.evaluate('window.fail=false')
    button('Send with 10s undo').click()
    expect(brave).to_have_attribute('aria-pressed','false')
    expect(button('Send with 10s undo')).to_have_attribute('aria-pressed','true')
    open_panel(False)
    expect(brave).to_be_disabled()
    manual.click()
    expect(manual).to_have_attribute('aria-pressed','true')
    assert not any(page.evaluate("Object.values(JSON.parse(localStorage.getItem('test-autos')))"))
    assert not errors and not page.evaluate('extra'), (errors, page.evaluate('extra'))
    print(width, 'Brave, double press, reload, failed save, custom send and disconnected reset OK')
    page.close()


if __name__ == '__main__':
    script = subprocess.check_output(['node', str(HERE/'workspace.fixture.cjs')]).decode()
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
        for size in (360, 1366):
            exercise(chrome, script, size)
        chrome.close()
