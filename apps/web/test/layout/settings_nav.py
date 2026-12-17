"""Offline settings navigation with synthetic data and blocked network."""
import os
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from workspace_layout import HERE, SIZES, load


def run(browser, bundle, w, h):
    page = browser.new_page(viewport={'width': w, 'height': h}, reduced_motion='reduce', service_workers='block')
    page.set_default_timeout(6000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/*', lambda r: r.fulfill(content_type='text/html', body='<!doctype html><meta charset="utf-8"><div id="root"></div>')
               if r.request.resource_type == 'document' else r.abort())
    page.route('**/brand/cecortex-logo.svg', lambda r: r.fulfill(content_type='image/svg+xml',
               path=str(HERE.parents[1]/'public/brand/cecortex-logo.svg')))
    page.add_init_script("Object.defineProperty(navigator,'mediaDevices',{value:undefined})")
    load(page, bundle, '?member&mock-google=off&mock-settings')

    def shot(tag):
        if os.getenv('SETTINGS_SHOTS'):
            page.screenshot(path=Path(os.environ['SETTINGS_SHOTS']) / f'{w}-{tag}.png')

    def button(label):
        return page.get_by_role('button', name=label, exact=True)

    field = page.locator('.conv-input')
    shot('stage')
    trigger = button('Settings')
    assert trigger.count() == 1, 'Settings must be discoverable outside the scrollable workspace ribbon'
    assert page.locator('.workspace-utilities').get_by_role('button', name='Settings', exact=True).count() == 1
    field.fill('Keep my draft')
    trigger.press('Enter')
    expect(button('Dark')).to_be_visible()
    expect(button('Sign out')).to_have_count(0)
    shot('appearance')
    button('Light').click()
    expect(button('Light')).to_have_attribute('aria-pressed', 'true')
    page.wait_for_function("getComputedStyle(document.querySelector('.lens-pill')).color === 'rgb(83, 92, 89)'")
    shot('light')
    button('Dark').click()
    picker = page.get_by_label('Settings category', exact=True)
    body = page.locator('.studio-desk-body')

    def go(label):
        if picker.is_visible():
            picker.select_option(label=label)
            expect(picker.locator('option:checked')).to_have_text(label)
        else:
            button(label).click()
            expect(button(label)).to_have_attribute('aria-current', 'page')
        assert body.evaluate('el=>el.scrollWidth <= el.clientWidth + 1'), (w, label, 'clipped')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        assert body.evaluate('el=>el.clientHeight >= 140'), (w, label, 'too short')
        assert page.locator('.settings-header button').last.evaluate("""el=>{
          const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}""")

    go('Voice & language')
    expect(button('Preview voice')).to_have_count(1)
    expect(page.get_by_text('AI model · admin')).to_have_count(0)
    expect(page.get_by_text('Save business profile')).to_have_count(0)
    go('Microphone')
    expect(button('Change microphone mode')).to_be_in_viewport()
    shot('mic')
    go('Connections')
    expect(page.get_by_role('region',name='Connected accounts',exact=True)).to_be_visible()
    go('Credits & usage')
    expect(page.get_by_text('Usage could not be read.')).to_be_visible()
    go('Account & app')
    expect(button('Sign out')).to_be_visible()
    expect(page.locator('a[href="/admin"]')).to_have_count(0)
    expect(page.locator('a[href="/app/account"]')).to_have_count(1)
    expect(page.locator('a[href="/pricing"]')).to_have_count(1)
    go('Business profile')
    details = page.get_by_label('Business details', exact=True)
    details.fill('Unsubmitted change')
    go('Appearance')
    go('Business profile')
    expect(details).to_have_value('Unsubmitted change', timeout=1000)
    page.evaluate("""() => {
      window.posts = [];
      window.fetch = async (url, opts) => {
        if (url !== '/api/cece/workspace-settings' || opts.method !== 'POST') return new Response(null,{status:503});
        posts.push(JSON.parse(opts.body));
        await new Promise(done => setTimeout(done,350));
        return Response.json({error:'Save failed. Try again.'},{status:503});
      };
    }""")
    button('Save business profile').dblclick()
    expect(page.get_by_text('Save failed. Try again.', exact=True)).to_be_visible()
    expect(details).to_have_value('Unsubmitted change')
    assert page.evaluate('posts.length') == 1, page.evaluate('posts')
    assert page.evaluate('posts[0].tenantId') == 'studio'
    page.locator('.settings-header button').last.focus()
    page.keyboard.press('Escape')
    expect(trigger).to_be_focused()
    expect(field).to_have_value('Keep my draft')
    expect(page.locator('.studio-desk')).to_have_count(0)
    trigger.click()
    button('Light').click()
    expect(button('Light')).to_have_attribute('aria-pressed', 'true')
    load(page, bundle, '?mock-settings')
    trigger.click()
    expect(button('Light')).to_have_attribute('aria-pressed', 'true', timeout=1200)
    go('Account & app')
    expect(page.locator('a[href="/admin"]')).to_have_count(1)
    page.locator('.settings-header button').last.click()
    expect(trigger).to_be_focused()
    assert not errors, errors
    page.close()
    print(w, h, 'OK', flush=True)


if __name__ == '__main__':
    script = subprocess.check_output(['node', str(HERE / 'workspace.fixture.cjs')]).decode()
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
        for width, height in SIZES:
            run(chrome, script, width, height)
        chrome.close()
