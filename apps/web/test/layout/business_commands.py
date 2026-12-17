"""Offline workspace test. Run with python -B apps/web/test/layout/business_commands.py."""
import subprocess

from playwright.sync_api import sync_playwright
from workspace_layout import HERE, load


def check(page):
    field = page.locator(".conv-input")
    page.evaluate("""() => {
      window.audioCalls = [];
      window.requests = [];
      window.notes = [];
      window.fetch = async (url, options = {}) => {
        const path = url.split('?')[0];
        window.requests.push([options.method || "GET", path]);
        if (path === "/api/cece/notes") return Response.json({notes: window.notes});
        return new Response(null, {status: 503});
      };
    }""")

    def submit(text):
        field.click()
        field.fill(text)
        field.press("Enter")

    def close():
        page.get_by_role("button", name="Return Cece to center stage", exact=True).click()
        page.locator(".studio-desk").wait_for(state="detached")

    submit("/brief")
    assert page.evaluate("requests.every(([method]) => method === 'GET')"), page.evaluate("requests")
    page.get_by_text("No strategy reviews", exact=False).first.wait_for()
    close()
    page.evaluate(r"""window.notes = [{id:'1', title:'Strategy: Bookings',
      body:'Status: Proposed — not approved for execution.\nGoal: Bookings\nReview date: 2024-01-01'}]""")
    for text in ["show my business briefing", "ano ang kailangan kong i-review?"]:
        submit(text)
        page.locator(".brief-item").get_by_text("Bookings", exact=True).wait_for()
        close()
    page.evaluate(r"""window.notes.push({id:'2', title:'Strategy: Retention',
      body:'Status: Proposed — not approved for execution.\nGoal: Retention\nOwner: Alex\nReview date: 2099-01-01'})""")
    submit("/brief")
    panel = page.locator(".studio-desk").get_by_role("region", name="Business briefing", exact=True)
    panel.wait_for()
    assert panel.get_by_role("button", name="Due now (1)").count() == 1, "Missing priority filter"
    panel.get_by_role("button", name="Due now (1)").click()
    assert panel.locator("article").count() == 1 and "Bookings" in panel.locator("article").inner_text()
    search = panel.get_by_role("searchbox")
    search.fill("alex")
    panel.get_by_text("No matching reviews.").wait_for()
    panel.get_by_role("button", name="Clear filters").click()
    assert panel.locator("article").count() == 2
    search.fill("alex")
    assert "Retention" in panel.locator("article").inner_text()
    assert panel.evaluate("e => e.scrollWidth <= e.clientWidth")
    panel.get_by_role("button", name="Review note").click()
    page.wait_for_function("document.activeElement.id === 'review-2'")
    close()
    submit("/strategy")
    goal = page.locator('.strategy-note[open] input[name="Goal"]')
    goal.wait_for()
    assert goal.input_value() == ""
    close()
    submit("/connections")
    page.get_by_role("region", name="Connected accounts", exact=True).wait_for()
    close()
    submit("/approve everything")
    page.get_by_text("Unknown command", exact=False).first.wait_for()
    for name in ["/brief", "/strategy", "/connections"]:
        page.get_by_text(name, exact=True).first.wait_for()
    close()
    submit("/")
    page.get_by_text("/brief", exact=True).first.click()
    page.locator(".brief-item").first.wait_for()
    close()
    assert page.evaluate("audioCalls") == [], page.evaluate("audioCalls")
    assert page.evaluate("""requests.every(([m, p]) => m === 'GET' &&
      ['/api/cece/notes','/api/connections/settings'].includes(p))"""), page.evaluate("requests")
    submit("Draft a marketing plan")
    page.wait_for_function("requests.some(([m,p]) => m === 'POST' && p === '/api/cece/chat')")
    print("Local commands, empty and populated briefing, proposal form, connections, help and ordinary chat OK")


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
