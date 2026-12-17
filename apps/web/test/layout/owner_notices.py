"""Offline owner drawer checks with the existing workspace bundle and a synthetic feed."""
import subprocess
from playwright.sync_api import sync_playwright, expect
from workspace_layout import HERE, load

bundle = subprocess.check_output(["node", str(HERE / "workspace.fixture.cjs")]).decode()
mock = """
window.scope = "a".repeat(64);
window.items = [{id:"b".repeat(64),kind:"appointment_change",urgency:"urgent",
  at:"2026-12-12T09:00:00Z",summary:"PRIVATE MESSAGE"},
  {id:"c".repeat(64),kind:"low"}, {id:"d".repeat(64),kind:"today",at:"2026-12-13"}];
window.calls = [];
window.fetch = async url => {
  calls.push(String(url));
  if (!String(url).startsWith("/api/cece/notifications?")) return new Response(null,{status:503});
  if (window.delay) {
    window.delay=false;
    const snapshot = Response.json({scope,items,partial:false});
    return new Promise(resolve => { window.finishLate = () => resolve(snapshot); });
  }
  if (window.fail) return new Response(null,{status:window.fail});
  return Response.json({scope,items,partial:!!window.partial});
};
"""
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome",headless=True,args=["--disable-background-networking"])
    page = browser.new_page(viewport={"width":360,"height":740})
    page.set_default_timeout(5500)
    page.route("**/*", lambda route: route.fulfill(content_type="text/html",
        body='<!doctype html><meta charset="utf-8"><div id="root"></div>')
        if route.request.resource_type == "document" else route.abort())
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    load(page, bundle, "?member")
    page.evaluate(mock)
    def refresh():
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    refresh()
    button = page.get_by_role("button",name="Notifications, 3 unread")
    expect(button).to_be_visible(timeout=2500)
    button.click()
    dialog = page.get_by_role("region",name="Workspace notices",exact=True)
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("Appointment change")
    expect(dialog).to_contain_text("Strategy review due today")
    expect(dialog).to_contain_text("Credits running low")
    expect(dialog).to_contain_text("Phone calls")
    expect(dialog).not_to_contain_text("PRIVATE")
    for w,h in [(320,640),(390,844),(844,390),(1366,768)]:
        page.set_viewport_size({"width":w,"height":h})
        page.wait_for_function("document.querySelector('.studio-desk').getBoundingClientRect().right <= innerWidth+1")
        assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth+1")
    dialog.get_by_role("button",name="Mark read",exact=True).first.click()
    expect(page.get_by_role("button",name="Notifications, 2 unread")).to_be_visible()
    dialog.get_by_role("button",name="Mark all read").click()
    assert not any(s in page.evaluate("JSON.stringify(localStorage)") for s in ["PRIVATE","appointment_change","example.test"])
    page.keyboard.press("Escape")
    read = page.get_by_role("button",name="Notifications, 0 unread")
    expect(read).to_be_focused()
    page.evaluate("window.scope='e'.repeat(64)")
    refresh()
    expect(button).to_be_visible()
    page.evaluate("window.scope='a'.repeat(64)")
    refresh()
    expect(read).to_be_visible()
    read.click()
    page.evaluate("""() => {
      window.scope = 'f'.repeat(64);
      Storage.prototype.setItem = () => { throw Error("blocked"); };
    }""")
    refresh()
    expect(button).to_be_visible()
    dialog.get_by_role("button",name="Mark all read").click()
    expect(dialog).to_contain_text("Read marks are temporary")
    refresh()
    expect(read).to_be_visible()
    page.evaluate("window.items=[];window.partial=true")
    refresh()
    expect(dialog).to_contain_text("Some notices")
    page.evaluate("window.partial=false")
    refresh()
    expect(dialog).to_contain_text("No notifications")
    page.evaluate("window.fail=503")
    refresh()
    expect(dialog).to_contain_text("Could not load")
    page.evaluate("window.delay=true; window.items=[{kind:'today',id:'a'.repeat(64)}]")
    refresh()
    page.wait_for_function("!!window.finishLate")
    page.evaluate("window.fail=403")
    refresh()
    expect(page.locator(".owner-bell")).to_have_count(0)
    page.evaluate("window.finishLate()")
    page.locator(".studio-desk").wait_for(state="detached")
    expect(page.locator(".owner-bell")).to_have_count(0)
    assert not page.evaluate("calls.some(url => /chat|voice-test|calls|tts/.test(url))")
    assert not errors, errors
    browser.close()
print("Owner notifications, mobile layout, focus, visibility, scope, privacy and errors passed.")
