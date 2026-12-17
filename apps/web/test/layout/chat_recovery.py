"""Offline Studio regression checks for overlapping requests and editable drafts."""
import subprocess
from playwright.sync_api import sync_playwright
from workspace_layout import HERE, load


def check(page, bundle):
    load(page, bundle)
    page.evaluate("""() => {
      window.voiceQA=true; window.listens=[]; window.answers=[]; window.chats=[];
      window.fetch=async (url,opts={}) => url==='/api/cece/chat'
        ? new Promise(resolve=>chats.push({signal:opts.signal,resolve}))
        : new Response(null,{status:503});
    }""")
    field = page.locator(".conv-input")

    def submit(text):
        field.fill(text)
        field.press("Enter")

    submit("Draft a proposal")
    submit("Draft a different proposal")
    submit("stop")
    page.wait_for_function("chats.length===3")
    assert page.evaluate("chats.map(c=>c.signal.aborted)") == [True, True, False]
    page.evaluate("""() => {
      for (const i of [2,1,0]) chats[i].resolve(Response.json({spokenReply:String(i),actions:[]}));
    }""")
    page.wait_for_function("answers.length>0")
    assert page.evaluate("answers.map(a=>a.line)") == ["2"]
    submit("x"*2001)
    alert = page.get_by_role("alert").filter(has_text="2,000")
    alert.wait_for()
    assert field.input_value() == "x"*2001 and page.evaluate("chats.length") == 3
    assert alert.evaluate("e=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().top>=0")
    submit("y"*2000)
    page.wait_for_function("chats.length===4")
    page.evaluate("chats[3].resolve(new Response(null,{status:413}))")
    alert.wait_for()
    assert field.input_value() == "y"*2000
    submit("another request")
    page.wait_for_function("chats.length===5")
    field.fill("newer input")
    page.evaluate("chats[4].resolve(new Response(null,{status:413}))")
    page.wait_for_timeout(100)
    assert field.input_value() == "newer input"
    assert page.evaluate("answers.length") == 1


if __name__ == "__main__":
    bundle = subprocess.check_output(["node", str(HERE / "workspace.fixture.cjs")]).decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--disable-background-networking"])
        for width in [360, 1366]:
            page = browser.new_page(service_workers="block", reduced_motion="reduce", viewport={"width":width,"height":800})
            page.set_default_timeout(6000)
            page.route("**/*",lambda r:r.fulfill(content_type="text/html",body='<meta charset="utf-8"><div id="root"></div>')
                       if r.request.resource_type=="document" else r.abort())
            page.add_init_script("Object.defineProperty(navigator,'mediaDevices',{value:undefined})")
            check(page, bundle)
            page.close()
            print("Stale requests, Stop and draft recovery OK",width)
        browser.close()
