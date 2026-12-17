"""Offline regression: real brand, silent motion, and safe chat starters."""
import subprocess
from playwright.sync_api import sync_playwright, expect
from workspace_layout import HERE, SIZES, load, geometry


def check(browser, script, w, h):
    page = browser.new_page(viewport={'width': w, 'height': h}, service_workers='block')
    page.set_default_timeout(8000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/*', lambda r: r.fulfill(content_type='text/html', body='<!doctype html><div id="root"></div>')
               if r.request.resource_type == 'document' else r.abort())
    page.route('**/brand/cecortex-logo.svg', lambda r: r.fulfill(content_type='image/svg+xml',
               path=str(HERE.parents[1]/'public/brand/cecortex-logo.svg')))
    page.add_init_script("Object.defineProperty(navigator,'mediaDevices',{value:undefined})")
    load(page, script, '?member&mock-settings')
    page.wait_for_timeout(500)
    assert not geometry(page, w, h)

    def logo(scope):
        img = page.locator(scope + ' img[src="/brand/cecortex-logo.svg"]:visible')
        expect(img).to_be_visible(timeout=1500)
        assert img.evaluate('el=>el.naturalWidth>0 && el.offsetWidth>=30')

    logo('.voice-topbar')
    wave = page.locator('.focus-stage canvas[data-ambient]')
    expect(wave).to_be_visible(timeout=1500)
    assert wave.bounding_box()['width'] > w * .5
    field = page.locator('.conv-input')
    if w >= 1280:
        assert field.bounding_box()['width'] > 435
        assert page.locator('.lens-ribbon').bounding_box()['height'] > 250
    if w in (390, 1366):
        def pixels():
            return wave.evaluate('el=>el.toDataURL()')
        before = pixels()
        bounds = field.bounding_box()
        page.wait_for_timeout(380)
        assert before != pixels() and bounds == field.bounding_box()
        page.emulate_media(reduced_motion='reduce')
        page.wait_for_timeout(200)
        paused = pixels()
        page.wait_for_timeout(320)
        assert paused == pixels()
    page.evaluate("""() => {const read = window.fetch; window.writes = [];
        window.fetch = (u,o={}) => { if (o.method && o.method !== 'GET') writes.push(u);return read(u,o); }; }""")
    if h > 620:
        for label, word in [('Draft email','email'), ('Plan a meeting','meeting'), ('Take a note','note')]:
            page.get_by_role('button',name=label,exact=True).click()
            expect(field).to_be_focused()
            assert word in field.input_value().lower()
            expect(page.get_by_role('button',name=label,exact=True)).to_be_hidden()
            field.fill('')
    if w in (390, 1366):
        rail = page.locator('.lens-ribbon')
        slot = rail.bounding_box()
        assert (slot['y'] > h * .8 if w == 390 else slot['x'] < w * .2)
        composer = field.bounding_box()
        page.get_by_role('button', name='Open today').click()
        expect(page.locator('.studio-desk[data-lens="today"]')).to_be_visible()
        assert rail.bounding_box() == slot and field.bounding_box() == composer
        if w == 1366:
            page.locator('.calendar-link').click()
        else:
            page.locator('.studio-subtab').filter(has_text='Calendar').click()
        expect(page.locator('.studio-desk[data-lens="calendar"]')).to_be_visible()
        assert rail.bounding_box() == slot and field.bounding_box() == composer
        page.locator('.lens-pill').filter(has_text='Chat').click()
        expect(wave).to_be_visible()
    field.fill('My unsent message')
    page.locator('.settings-trigger').click()
    logo('#workspace-settings')
    page.get_by_role('button', name='Light', exact=True).click()
    page.locator('.settings-back').click()
    expect(field).to_have_value('My unsent message')
    expect(wave).to_be_visible()
    assert not page.evaluate('writes') and not errors, (errors, page.evaluate('writes'))
    page.close()
    print(w, 'logo, workspace, appearance and unsent message OK', flush=True)


if __name__ == '__main__':
    script = subprocess.check_output(['node', str(HERE / 'workspace.fixture.cjs')]).decode()
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel='chrome')
        for size in [(320, 690), (360, 640), (740, 390), (2503, 1276), *SIZES]:
            check(chrome, script, *size)
        chrome.close()
