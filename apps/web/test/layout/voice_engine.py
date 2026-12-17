"""Offline real speech engine: substitute only browser recognition and the network."""
import os
import subprocess

from playwright.sync_api import sync_playwright
from workspace_layout import HERE, load


def check(page):
    page.evaluate("""()=>{
      window.sessions=[]; window.sent=[];window.paid=[];
      window.SpeechRecognition=class {
        start(){sessions.push(this)} stop(){this.onend?.()} abort(){}
        say(words){const r=Object.assign([{transcript:words}],{isFinal:true}); this.onresult({resultIndex:0,results:[r]})}
      };
      window.fetch=async(url,opts={})=>{
        if(url==='/api/cece/chat'){sent.push(JSON.parse(opts.body).message);return Response.json({spokenReply:'Okay.',actions:[],endConversation:false})}
        if(url.includes('transcribe') || (url==='/api/cece/tts' && (sent.length || !JSON.parse(opts.body).freeOnly)))paid.push(url);
        return new Response(null,{status:503})
      };
    }""")
    page.locator('.conv-mic-btn').click();page.get_by_text('Start conversation',exact=True).click()
    for i,text in enumerate(['Hello','Hello, review my proposal']):
        page.wait_for_function('n=>sessions.length===n',arg=i+1)
        page.evaluate('t=>sessions.at(-1).say(t)',text)
        page.wait_for_function('n=>sessions.length===n',arg=i+2,timeout=10000)
    assert page.evaluate('sent')==['Hello, review my proposal'],page.evaluate('sent')
    page.evaluate("sessions.at(-1).say('Do not send this')")
    page.get_by_text('Stop mic',exact=True).first.click()
    page.wait_for_timeout(2200)
    assert page.evaluate('sessions.length===3 && sent.length===1 && !paid.length')
    print('Real engine + simulated recognition: greeting, follow-up, cancellation and no metered STT or TTS retries OK')

if __name__ == "__main__":
    os.environ["TEST_REAL_SPEECH"]="1"
    bundle = subprocess.check_output(["node", str(HERE / "workspace.fixture.cjs")]).decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--disable-background-networking"])
        page = browser.new_page(reduced_motion="reduce", service_workers="block", viewport={"width": 1366, "height": 800})
        page.set_default_timeout(6000)
        page.route("**/*", lambda route: route.fulfill(content_type="text/html",
                   body='<!doctype html><meta charset="utf-8"><div id="root"></div>')
                   if route.request.resource_type == "document" else route.abort())
        page.add_init_script("Object.defineProperty(navigator,'mediaDevices',{value:undefined})")
        page.on("pageerror", lambda e: print(e))
        load(page, bundle)
        check(page)
        browser.close()