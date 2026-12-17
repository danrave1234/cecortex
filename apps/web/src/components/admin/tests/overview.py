"""Run with python -B apps/web/src/components/admin/tests/overview.py."""
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright, expect

admin = Path(__file__).resolve().parent.parent
bundle = subprocess.check_output(["node", "tests/overview.fixture.cjs"], cwd=admin).decode()
css = (admin.parents[1] / "app/globals.css").read_text(encoding="utf8") + (admin / "admin.css").read_text(encoding="utf8")
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", timeout=6000, headless=True, args=["--disable-background-networking"])
    page = browser.new_page()
    page.set_default_timeout(6500)
    page.route("**/*", lambda route: route.abort())
    page.route("https://overview.test/*", lambda route: route.fulfill(
        content_type="text/html", body='<!doctype html><html><body><div id="root"></div></body></html>'
    ) if route.request.is_navigation_request() else route.abort())
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def load(state):
        page.goto("https://overview.test/" + state + "#" + state)
        page.add_style_tag(content=":root{--font-sans:system-ui}" + css)
        page.add_script_tag(content=bundle)

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert page.evaluate("""[...document.querySelectorAll('.adm-table-wrap, input, button, select')]
            .filter(n => n.offsetWidth).every(n => n.getBoundingClientRect().right <= innerWidth + 1
            && n.getBoundingClientRect().left >= -1 && (!n.matches('.adm-table-wrap') || n.scrollWidth <= n.clientWidth+1))""")

    load("denied")
    expect(page.locator("body")).to_have_text("Denied")
    assert page.evaluate("window.reads") == 0
    load("overview")
    expect(page.get_by_text("Service checks", exact=False)).to_be_visible(timeout=2500)
    page.locator(".adm-health summary").click()
    expect(page.locator(".adm-health")).to_contain_text("Unknown")
    work = page.get_by_role("searchbox", name="Search workspaces")
    accounts = page.get_by_role("searchbox", name="Search accounts")
    expect(work).to_be_visible(timeout=2500)
    rows = page.locator(".adm-table tbody tr:visible")
    for width in (320, 390, 768, 1024, 1200, 1440):
        page.set_viewport_size({"width": width, "height": 820})
        fits()
    work.fill("  cafe   SHOP ")
    expect(rows).to_have_count(3)
    work.fill("example.test")
    expect(rows).to_have_count(3)
    work.press("Escape")
    accounts.fill("@kai")
    expect(rows).to_have_count(5)
    accounts.fill("google bay")
    expect(rows).to_have_count(5)
    accounts.fill("missing")
    expect(page.get_by_text("No matching accounts.")).to_be_visible()
    page.get_by_role("button", name="Reset accounts").click()
    status = page.get_by_label("Credit status")
    for label in ("Low", "Unknown", "Out of credits", "Active"):
        status.select_option(label=label)
        expect(rows).to_have_count(3)
    work.fill("West")
    expect(page.get_by_text("No matching workspaces.")).to_be_visible()
    page.get_by_role("button", name="Reset workspaces").click()
    expect(rows).to_have_count(6)
    page.get_by_role("button", name="Review usage").click()
    review = page.locator(".adm-usage-list li")
    expect(review.first).to_contain_text("Bay Studio")
    page.get_by_label("Rank by").select_option(label="Monthly cost")
    expect(review.first).to_contain_text("East")
    expect(review.nth(2)).to_contain_text("Café North")
    expect(review.last).to_contain_text("West")
    expect(page.get_by_text("Partial usage.")).to_be_visible()
    page.get_by_label("Rank by").select_option(label="Listening time")
    expect(review.first).to_contain_text("Café North")
    expect(review.first).to_contain_text("<$0.01")
    expect(page.get_by_text("18 replies this month")).to_be_visible()
    page.set_viewport_size({"width": 320, "height": 720})
    fits()
    work.fill("Bay")
    expect(review).to_have_count(1)
    expect(page.get_by_text("12 replies this month")).to_be_visible()
    review.first.get_by_role("button").click()
    expect(page.locator(".adm-inline:visible")).to_have_count(1)
    expect(page.locator(".adm-table tbody tr:focus")).to_contain_text("Bay Studio")
    assert page.evaluate("window.writes") == []
    page.locator(".adm-inline:visible input[name=credits]").fill("10")
    active = page.locator(".adm-inline:visible")
    active.locator("button").click()
    assert page.evaluate("window.writes") == []
    assert active.locator("input[name=reference]").count() == 1
    active.locator("input[name=reference]").fill("BANK-000019")
    active.locator("input[name=verified]").check()
    active.locator("button").click()
    expect(page.get_by_text("Added", exact=True)).to_be_visible()
    assert page.evaluate("window.writes[0].tenantId") == "tenant-1"
    load("empty")
    expect(page.get_by_text("No workspaces yet.")).to_be_visible()
    assert not errors, errors
    browser.close()
print("Admin search, usage, access, credit targeting and responsive checks passed.")
