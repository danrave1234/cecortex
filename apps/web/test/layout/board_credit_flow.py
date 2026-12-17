"""Offline workspace test. Run with python -B apps/web/test/layout/business_commands.py."""
import subprocess

from playwright.sync_api import sync_playwright
from workspace_layout import HERE, load

def check(page):
    page.evaluate("""() => {
      window.ops=[];
      let task={id:'a',version:1,title:'Review invoice',board:'Collections',owner:'Sam',priority:'High',status:'To do',due:new Date().toISOString().slice(0,10),zone:'UTC'};
      window.fetch=async (url,opts={})=>{
        if(!url.startsWith('/api/cece/boards'))return new Response(null,{status:503});
        if(!opts.body)return Response.json({items:[task]});
        const x=JSON.parse(opts.body);window.ops.push(x.action);
        if(x.action==='edit'){task={...task,...x.card};return Response.json({ok:true})}
        if(x.action==='push'){task={...task,version:2,title:'Updated invoice'};return Response.json({error:'Calendar was updated. Compare again.'},{status:409})}
        if(x.action==='preview')return Response.json({mode:'create',account:'Demo',approval:'fixture'});
        return new Response(null,{status:403});
      }
    }""")
    field=page.locator('.conv-input');field.fill('/boards');field.press('Enter')
    desk=page.locator('.board-desk')
    desk.get_by_label('Move Review invoice').select_option('Doing')
    desk.get_by_text('Doing · 1',exact=True).wait_for()
    for view in ['Overview','Calendar']:
        desk.get_by_role('button',name=view,exact=True).click()
        desk.get_by_text('Review invoice',exact=True).wait_for()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    desk.get_by_role('button',name='Sync',exact=True).click()
    for provider in ['Google Calendar','Outlook Calendar']:
        desk.locator('select').select_option(label=provider)
        desk.get_by_text('Compare with '+provider,exact=True).click()
        desk.get_by_text('Approve creation in '+provider,exact=True).wait_for()
    assert page.evaluate('ops')==['edit','preview','preview']
    desk.get_by_text('Approve creation in Outlook Calendar',exact=True).click()
    desk.get_by_text('Updated invoice',exact=True).wait_for()
    assert 'Calendar was updated' in desk.inner_text() and 'Sync confirmed' not in desk.inner_text()
    assert page.evaluate('ops').count('push')==1
    print('Shared card, move, overview, calendar, Google + Outlook approval previews passed',page.viewport_size)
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
        page.set_viewport_size({'width':1366,'height':768})
        load(page,bundle)
        check(page)
        browser.close()