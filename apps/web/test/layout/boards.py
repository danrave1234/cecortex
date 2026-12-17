"""Offline browser checks for the real board drawer with a simulated task endpoint."""
import subprocess
from playwright.sync_api import sync_playwright, expect
from workspace_layout import HERE,load

bundle=subprocess.check_output(["node",str(HERE/"workspace.fixture.cjs")]).decode()
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel="chrome",headless=True,args=["--disable-background-networking"])
    page=browser.new_page(viewport={"width":360,"height":780},reduced_motion="reduce")
    page.set_default_timeout(5000)
    page.route("**/*",lambda r:r.fulfill(content_type="text/html",body='<!doctype html><div id="root"></div>') if r.request.resource_type=="document" else r.abort())
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    load(page,bundle)
    page.evaluate("""()=>{
      window.items=[{board:'Inbox',title:'Check receipts',id:'1',version:1,status:'Doing',due:'',priority:'Normal',owner:'Jo',zone:'Asia/Manila'}];
      window.actions=[];
      window.fetch=async(url,opt={})=>{
        if(!url.startsWith('/api/cece/boards?'))return new Response(null,{status:503});
        if(opt.body){
          const v=JSON.parse(opt.body);
          actions.push(v.action);
          if(v.action==='create')items.push({...v.card,id:'2',version:1,title:v.title});
          if(v.action==='edit')Object.assign(items.find(t=>t.id===v.id),v.card,{title:v.title});
          if(v.action==='preview')return Response.json({mode:'create',account:'sample@example.test',approval:'fixture'});
        }
        return Response.json({items});
      };
    }""")
    def command(name):
        field=page.locator(".conv-input")
        field.fill("/"+name)
        field.press("Enter")
    def close():
        page.keyboard.press("Escape")
        page.locator(".studio-desk").wait_for(state="detached")
    panel=page.locator(".board-desk")
    def click(label):
        panel.get_by_role("button",name=label,exact=True).first.click()
    def fits():
        for w,h in [(320,680),(390,844),(844,390),(1366,768)]:
            page.set_viewport_size({"width":w,"height":h})
            assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth"), w
    command("boards")
    click("New task")
    panel.get_by_label("Task title").fill("Collect invoice")
    panel.get_by_label("Board name").fill("Wholesale")
    panel.get_by_label("Owner").fill("Mia")
    panel.get_by_label("All-day deadline").fill("2020-01-01")
    fits()
    click("Save task")
    expect(panel).to_contain_text("Overdue")
    fits()
    panel.get_by_label("Move Collect invoice").select_option("Doing")
    expect(panel).to_contain_text("Doing · 1")
    click("Overview")
    expect(panel).to_contain_text("Collect invoice")
    click("Sync")
    click("Compare with Google Calendar")
    expect(panel).to_contain_text("Approve creation")
    assert page.evaluate("actions")==["create","edit","preview"]
    fits()
    click("Back to board")
    close()
    page.evaluate("delete items.find(t => t.id === '1').due")
    command("calendar")
    expect(panel).to_contain_text("Check receipts")
    expect(panel).to_contain_text("Unscheduled")
    fits()
    close()
    page.set_viewport_size({"width":360,"height":780})
    page.get_by_role("button",name="Boards",exact=True).click()
    expect(panel).to_contain_text("Collect invoice")
    close()
    page.evaluate("""() => { window.fetch=async()=>Response.json({error:'Boards and calendar are unavailable. Task storage is not ready.'},{status:503}) }""")
    for name in ("boards","calendar","tasks"):
        command(name)
        expect(page.get_by_role("alert")).to_contain_text("unavailable")
        expect(page.locator(".board-lanes,.board-days,.task-desk form")).to_have_count(0)
        close()
    assert not errors,errors
    browser.close()
print("Board creation, deadlines, moving, overview, calendar, sync consent, compact navigation and four viewport sizes passed.")
