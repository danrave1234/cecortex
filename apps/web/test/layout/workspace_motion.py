"""Offline regression: selection motion, immediate navigation and reduced motion."""
import subprocess
from playwright.sync_api import sync_playwright, expect
from workspace_layout import HERE, load


def check(browser, script, w, h, reduced):
    page = browser.new_page(viewport={'width': w, 'height': h}, service_workers='block')
    page.set_default_timeout(8000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/*', lambda r: r.fulfill(content_type='text/html', body='<!doctype html><div id="root"></div>')
               if r.request.resource_type == 'document' else r.abort())
    page.route('**/brand/cecortex-logo.svg', lambda r: r.fulfill(content_type='image/svg+xml',
               path=str(HERE.parents[1]/'public/brand/cecortex-logo.svg')))
    page.add_init_script("Object.defineProperty(navigator,'mediaDevices',{value:undefined})")
    page.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')
    load(page, script, '?member&mock-settings')
    page.evaluate("""() => {
        window.moves = [];
        document.addEventListener('animationstart', e => moves.push(e.animationName));
    }""")
    field = page.locator('.conv-input')
    today = page.locator('.lens-pill[aria-label="Open today"]')
    chat = page.locator('.lens-pill').first
    today.click()
    expect(today).to_have_attribute('data-active', 'true')
    if not reduced:
        page.wait_for_function("moves.includes('workspace-slide')", timeout=1500)
    chat.click()
    expect(chat).to_have_attribute('data-active', 'true')
    # Seek through the entrance instead of relying on the browser's frame rate.
    if not reduced:
        positions = page.locator('.chat-starters button').first.evaluate("""el => {
            const a = el.getAnimations().find(a => a.animationName);
            if (!a) return [];
            a.pause();
            const y = [0, .5, 1].map(p => {
                a.currentTime = a.effect.getComputedTiming().duration * p;
                return el.getBoundingClientRect().y;
            });
            a.finish();
            return y;
        }""")
        assert len(set(positions)) <= 1, positions
    page.get_by_text('Draft email', exact=True).click()
    expect(field).to_be_focused()
    trigger = page.locator('.settings-trigger')
    trigger.press('Enter')
    wave = page.locator('.appearance-stage [data-ambient]')
    expect(wave).to_be_visible()
    page.wait_for_function("document.querySelector('.appearance-stage [data-ambient]').height !== 150")
    # Reassigning either canvas dimension clears the entire wave mid-transition.
    before = wave.evaluate("""canvas => {
        window.resets = 0;
        new MutationObserver(() => resets++).observe(canvas, {attributeFilter:['width','height']});
        return canvas.toDataURL();
    }""")
    page.locator('.appearance-motion button').last.click()
    page.wait_for_function('(url) => document.querySelector(".appearance-stage [data-ambient]").toDataURL() !== url', arg=before)
    assert page.evaluate('resets') == 0, 'Wave reset during state change'
    nav = page.locator('.settings-nav')
    if nav.locator('select').is_visible():
        nav.locator('select').select_option('voice')
    else:
        nav.locator('button').filter(has_text='Voice').first.click()
    expect(nav.locator('select')).to_have_value('voice')
    page.keyboard.press('Escape')
    expect(trigger).to_be_focused()
    expect(field).to_have_value('Draft an email to ')
    field.fill('/')
    expect(page.locator('.slash-palette')).to_be_visible()
    if not reduced:
        page.wait_for_function("moves.includes('workspace-pop')", timeout=2000)
    field.fill('Keep this')
    page.evaluate("""async () => {
        const trigger = document.querySelector('.settings-trigger');
        for (let i = 0; i < 3; i++) {
            trigger.click();
            await Promise.resolve();
            document.querySelector('.settings-back').click();
            await Promise.resolve();
        }
    }""")
    expect(field).to_have_value('Keep this')
    expect(trigger).to_be_focused()
    page.wait_for_timeout(360)
    moves = page.evaluate('moves')
    expected = {'workspace-slide', 'workspace-reveal', 'workspace-pop', 'workspace-send'}
    if reduced:
        assert not expected.intersection(moves), moves
    else:
        assert expected.issubset(moves), moves
    assert not errors, errors
    # Observe the first painted card style, before its spring has time to settle.
    page.evaluate("""() => {
        window.voiceQA = true; window.answers = []; window.listens = [];
        window.fetch = async url => url === '/api/cece/chat'
          ? Response.json({spokenReply:'For review', actions:[{
              type:'show_draft', kind:'email', to:'alex@example.test', subject:'Motion', body:'Not sent'
            }]}) : new Response(null, {status:503});
        const observer = new MutationObserver(() => {
            const draft = document.querySelector('article[data-kind=draft]');
            if (!draft) return;
            window.firstStyle = [getComputedStyle(draft).opacity, getComputedStyle(draft).transform];
            observer.disconnect();
        });
        observer.observe(document.body, {childList:true, subtree:true});
    }""")
    field.fill('Prepare my follow-up for review')
    field.press('Enter')
    draft = page.locator('article[data-kind=draft]')
    expect(draft).to_be_visible()
    first = page.evaluate('firstStyle')
    if reduced:
        assert first == ['1', 'none'], first
    else:
        assert first[1] != 'none', first
    expect(draft).to_have_css('opacity', '1')
    assert not errors, errors
    print(w, reduced, sorted(set(moves)), first)
    page.close()


if __name__ == '__main__':
    script = subprocess.check_output(['node', str(HERE / 'workspace.fixture.cjs')]).decode()
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel='chrome')
        for reduced in (False, True):
            for size in [(1366, 768), (390, 844)]:
                check(chrome, script, *size, reduced)
        chrome.close()
