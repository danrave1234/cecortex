"""Offline workspace test. Run with python -B apps/web/test/layout/business_commands.py."""
import subprocess

from playwright.sync_api import sync_playwright
from workspace_layout import HERE, load

def check(page):
    page.evaluate("""() => {window.fetch=async url=>Response.json({balance:22,granted:25,unlimited:false,thisMonth:[],topUps:[],recent:Array.from({length:45},(_,i)=>({at:i===44?'2025-05-06T11:00:00Z':'2026-06-07T11:00:00Z',label:i===44?'Listening':'Replies',detail:i===44?'7 s':'Model',credits:i===44?0.002:0.1}))})}""")
    page.get_by_role('button', name='Settings', exact=True).click()
    page.get_by_label('Settings category', exact=True).select_option('usage')
    page.get_by_text('Credits added',exact=True).wait_for()
    assert page.get_by_text('Usage history',exact=True).count(), 'Missing history'
    page.get_by_label('Activity type').select_option(label='Listening')
    assert '7 s' in page.locator('.usage-recent').inner_text()
    assert '<₱0.01' in page.locator('.usage-recent').inner_text()
    page.get_by_label('From date').fill('2026-01-01')
    page.get_by_text('No matching activity.').wait_for()
    page.get_by_role('button',name='Reset filters').click()
    assert page.locator('.usage-recent li').count()==20
    page.get_by_role('button',name='Show more activity').click()
    assert page.locator('.usage-recent li').count()==40
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    print('History filters, sub-cent cost, reset, pagination and width passed')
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