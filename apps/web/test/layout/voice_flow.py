"""Offline workspace test. Run with python -B apps/web/test/layout/voice_flow.py."""
import subprocess

from playwright.sync_api import sync_playwright
from workspace_layout import HERE, load


def check(page):
    def init():
        page.evaluate("""()=>{window.voiceQA=true;window.listens=[];window.answers=[];window.chats=[];
          window.fetch=async(url,opts={})=>{if(url==='/api/cece/chat'){chats.push(JSON.parse(opts.body));return Response.json({spokenReply:'Ready',actions:[],endConversation:false})}return new Response(null,{status:503})}}
        """)
    init()
    mic=page.locator('.conv-mic-btn')
    mic.click();page.get_by_role('button',name='Start conversation Listens after replies until silence or Stop mic',exact=True).click()
    for i in range(2):
        page.wait_for_function('n=>listens.length===n',arg=i+1)
        assert page.evaluate('listens.every(x=>!x.allowServerFallback&&!x.preferServerTranscribe)')
        page.evaluate("listens.at(-1).onFinal('Review my schedule please')")
        page.wait_for_function('n=>answers.length===n',arg=i+1)
        assert page.evaluate('listens.length')==i+1
        page.evaluate('answers.at(-1).onEnd()')
    page.wait_for_function('listens.length===3')
    assert page.evaluate('chats.length===2 && chats[1].history.length===2')
    page.get_by_text('Stop mic',exact=True).click()
    page.evaluate('answers.at(-1).onEnd()');assert page.evaluate('listens.length')==3
    load(page,bundle);init();assert page.evaluate('listens.length')==0
    mic.click();page.wait_for_function('listens.length===1')
    for n in [1,2,3]:
        page.evaluate("listens.at(-1).onFinal('Hello')")
        assert page.evaluate('answers.length')==n-1
        page.wait_for_function('n=>answers.length===n',arg=n)
        page.evaluate('answers.at(-1).onEnd()')
        page.wait_for_function('n=>listens.length===n+1',arg=n)
    assert page.evaluate('new Set(answers.map(a=>a.line)).size===3 && chats.length===0')
    page.evaluate('listens.at(-1).onSilenceTimeout()');page.get_by_text('Stop mic',exact=True).wait_for(state='detached')
    field = page.locator('.conv-input')
    field.fill('/settings')
    field.press('Enter')
    page.get_by_label('Settings category',exact=True).select_option('microphone')
    page.get_by_role('button',name='Change microphone mode',exact=True).click()
    picker = page.get_by_role('group',name='Choose microphone')
    picker.wait_for()
    assert page.evaluate('listens.length===4 && chats.length===0')
    picker.get_by_role('button',name='Use browser once Single voice turn using browser speech',exact=True).click()
    page.wait_for_function('listens.length===5')
    assert page.evaluate('!listens.at(-1).conversation && !listens.at(-1).allowServerFallback')
    page.evaluate("listens.at(-1).onFinal('Review my schedule please')")
    page.wait_for_function('answers.length===4');page.evaluate('answers[3].onEnd()');assert page.evaluate('listens.length')==5
    load(page,bundle,"?mock-mic-options")
    init()
    field.fill('/settings')
    field.press('Enter')
    page.get_by_label('Settings category',exact=True).select_option('microphone')
    page.get_by_role('button',name='Change microphone mode',exact=True).click()
    assert page.evaluate('listens.length===0 && chats.length===0')
    picker.get_by_role('button',name='Use credits once High-accuracy cloud transcription for one request',exact=True).click()
    page.wait_for_function('listens.length===1')
    assert page.evaluate("listens[0].preferServerTranscribe && !Object.values(localStorage).includes('metered')")
    load(page,bundle,"?mock-mic-options")
    init()
    assert page.evaluate("listens.length===0")
    mic.click()
    page.wait_for_function('listens.length===1')
    assert page.evaluate("!listens[0].preferServerTranscribe && !listens[0].allowServerFallback && !listens[0].conversation")
    print('Two replies, next listen, stop, remembered mode, silence, one-shot OK')

if __name__ == "__main__":
    bundle = subprocess.check_output(["node", str(HERE / "workspace.fixture.cjs")]).decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--disable-background-networking"])
        page = browser.new_page(reduced_motion="reduce", service_workers="block", viewport={"width": 360, "height": 800})
        page.set_default_timeout(6000)
        page.route("**/*", lambda route: route.fulfill(content_type="text/html",
                   body='<!doctype html><meta charset="utf-8"><div id="root"></div>')
                   if route.request.resource_type == "document" else route.abort())
        page.add_init_script("Object.defineProperty(navigator,'mediaDevices',{value:undefined})")
        page.on("pageerror", lambda e: print(e))
        load(page, bundle)
        check(page)
        browser.close()
