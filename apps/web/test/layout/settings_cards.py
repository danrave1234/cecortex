"""Real workspace UI, offline assistant responses. No provider, audio or browser tabs."""
import os
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from workspace_layout import HERE, load


def verify(browser, bundle, width, height):
    page = browser.new_page(viewport=dict(width=width, height=height), service_workers='block')
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.route('**/*', lambda r: r.fulfill(content_type='text/html', body='<!doctype html><div id="root"></div>')
               if r.request.resource_type == 'document' else r.abort())
    page.route('**/brand/cecortex-logo.svg',lambda r:r.fulfill(content_type='image/svg+xml',path=str(HERE.parents[1]/'public/brand/cecortex-logo.svg')))
    page.add_init_script("Object.defineProperty(navigator,'mediaDevices',{value:undefined})")
    load(page, bundle, '?member&mock-google=on&mock-settings')
    page.evaluate("""() => {
        window.voiceQA=true;window.answers=[];window.listens=[];window.tabs=[]; window.writes=[]; window.open=(...a)=>{tabs.push(a);return null};
        window.fetch=async (url, options={})=>{
          if(url==='/api/cece/chat')return Response.json({spokenReply:'For review',actions:window.actions});
          if(options.method==='POST')writes.push([url,JSON.parse(options.body).mode]);
          return new Response(null,{status:503});
        };
    }""")
    field = page.locator('.conv-input')
    trigger = page.locator('.settings-trigger')
    panel = page.locator('#workspace-settings')
    def submit(actions):
        page.evaluate('(a)=>{window.actions=a}',actions)
        field.fill('Prepare my follow-up for review')
        field.press('Enter')
    def shot(name):
        if os.getenv('SETTINGS_SHOTS'):
            page.screenshot(path=Path(os.environ['SETTINGS_SHOTS']) / f'{width}-{name}.png')
    submit([dict(type='browser_action',operation='open_url',target='https://mail.google.com/'),
            dict(type='show_draft',kind='email',to='alex@example.test',subject='Studio quote',body='Review only')])
    draft = page.locator('.focus-stage article[data-kind=draft]')
    link = page.locator('.focus-stage a[href^="https://mail.google.com"]')
    expect(draft).to_be_visible()
    expect(link).to_have_attribute('target','_blank')
    assert page.evaluate('tabs') == [['https://mail.google.com/', '_blank','noopener,noreferrer']]
    mail = draft.locator('a[href^="mailto:"]').get_attribute('href')
    assert 'alex%40example.test' in mail
    draft.get_by_text('Expand',exact=True).click()
    full = page.locator('.action-card-full[data-kind=draft]')
    expect(full).to_contain_text('Review only')
    field.fill('Keep my unsent draft')
    shot('email-before')
    trigger.click()
    panel.wait_for()
    page.keyboard.press('Escape')
    expect(panel).to_have_count(0)
    expect(full).to_be_visible(timeout=1200)
    expect(full.locator('a[href^="mailto:"]')).to_have_attribute('href',mail)
    expect(field).to_have_value('Keep my unsent draft')
    shot('email-return')
    page.keyboard.press('Escape')
    expect(draft).to_be_visible()
    expect(link).to_be_visible()
    assert page.evaluate('tabs.length===1 && !writes.length')
    trigger.press('Enter')
    panel.wait_for()
    expect(field).to_be_hidden()
    expect(page.locator('.voice-topbar')).to_be_hidden()
    assert panel.evaluate('el=>el.clientWidth>=innerWidth-2 && el.clientHeight>=innerHeight-2')
    wave = panel.locator('canvas[data-ambient]')
    def pixels():
        return wave.evaluate("c=>c.toDataURL()")
    for label in ['Idle','Listening','Thinking','Speaking']:
        panel.get_by_role('button',name=label,exact=True).click()
        page.wait_for_timeout(140)
        first = pixels()
        page.wait_for_timeout(400)
        assert len(first)>500 and first!=pixels(),label
    page.emulate_media(reduced_motion='reduce')
    page.wait_for_timeout(180)
    still=pixels()
    orb=panel.locator('.appearance-stage .orb-canvas')
    frozen=orb.evaluate('c=>c.toDataURL()')
    page.wait_for_timeout(350)
    assert still==pixels()
    assert frozen==orb.evaluate('c=>c.toDataURL()'),'Orb kept animating with reduced motion'
    page.emulate_media(reduced_motion='no-preference')
    page.wait_for_timeout(400)
    assert still!=pixels()
    assert page.evaluate('!writes.length && tabs.length===1')
    panel.get_by_role('button',name='Cards (2)',exact=True).click()
    tray=panel.get_by_role('region',name='Workspace cards',exact=True)
    expect(tray).to_be_visible()
    expect(tray.locator('a[href^="mailto:"]')).to_have_attribute('href',mail)
    expect(tray.locator('a[href^="https://mail.google.com"]')).to_have_attribute('target','_blank')
    shot('cards-open')
    page.keyboard.press('Escape')
    expect(tray).to_be_hidden()
    expect(panel).to_be_visible()
    page.keyboard.press('Escape')
    expect(trigger).to_be_focused()
    expect(draft).to_be_visible()
    submit([dict(type='propose_event',title='Planning',start='2028-01-01T09:00:00Z',end='2028-01-01T10:00:00Z',timeZone='UTC',approval='fixture'),
            dict(type='send_email',to='alex@example.test',subject='Check quote',body='Never send',auto=True,approval='fixture')])
    page.locator('.focus-stage [data-kind=event]').wait_for()
    page.locator('.focus-stage [data-kind=send]').wait_for()
    trigger.click()
    undo = page.get_by_role('button',name='Undo',exact=True)
    expect(undo).to_be_in_viewport()
    undo.click()
    page.wait_for_function('writes.length===1')
    assert page.evaluate('writes[0][1]')=='cancel_auto',page.evaluate('writes')
    page.keyboard.press('Escape')
    expect(page.locator('.focus-stage [data-kind=event]')).to_be_visible()
    expect(page.locator('.focus-stage [data-kind=send]')).to_be_visible()
    assert not errors,errors
    page.close()
    print(width,'Email expansion, blocked Gmail link, unsent text, motion, calendar and Undo OK')


if __name__=='__main__':
    bundle=subprocess.check_output(['node',str(HERE/'workspace.fixture.cjs')]).decode()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome')
        for size in [(1366,768),(360,800),(844,390)]:
            verify(browser,bundle,*size)
        browser.close()
