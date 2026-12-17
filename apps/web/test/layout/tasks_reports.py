"""Local only. Real workspace bundle, in-memory mock API and synthetic Office files."""
from io import BytesIO
from pathlib import Path
import json, subprocess, tempfile, zipfile
from xml.etree import ElementTree as ET
import openpyxl
from playwright.sync_api import sync_playwright, expect
from workspace_layout import HERE, load
book=openpyxl.Workbook()
sheet=book.active
sheet.title="Collections"
sheet.append(["Invoice","Customer","Due date","Amount","Paid","Currency","Status"])
sheet.append(["A","=test","2025-10-01",150,50,"PHP","Partial"])
sheet["B2"].data_type="s"
sheet.append(["B","Pat","2025-11-01",500,500,"PHP","Paid"])
def save():
    data=BytesIO()
    book.save(data)
    return data.getvalue()
sample=save()
sheet["A3"]="=1+1"
unsafe=save()
sheet["A3"]="B"
sheet["A3"].hyperlink="https://example.invalid"
linked=save()
def modified(path,data):
    buf=BytesIO(sample)
    with zipfile.ZipFile(buf,"a",compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr(path,data)
    return buf.getvalue()
macro=modified("xl/vbaProject.bin",b"blocked")
oversize=modified("extra.xml",b"x"*4100000)
traversal=modified("../other.xml",b"blocked")

def check_file(ext,data):
    with zipfile.ZipFile(BytesIO(data)) as z:
        assert z.testzip() is None
        for name in z.namelist():
            if name.endswith((".xml",".rels")): ET.fromstring(z.read(name))
        if ext=="xlsx":
            ws=openpyxl.load_workbook(BytesIO(data)).active
            assert ws["B2"].data_type!="f" and "test" in ws["B2"].value
            assert ws["E2"].value==100
        else:
            main="word/document.xml" if ext=="docx" else "ppt/slides/slide1.xml"
            assert "PHP 100.00" in "".join(ET.fromstring(z.read(main)).itertext())

bundle=subprocess.check_output(["node",str(HERE/"workspace.fixture.cjs")]).decode()
with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
    browser=pw.chromium.launch(channel="chrome",headless=True,args=["--disable-background-networking"])
    page=browser.new_page(viewport={"width":360,"height":780},reduced_motion="reduce")
    page.set_default_timeout(15000)
    page.route("**/*",lambda r:r.fulfill(content_type="text/html",body='<!doctype html><div id="root"></div>') if r.request.resource_type=="document" else r.abort())
    errors=[]
    page.on("pageerror",lambda e:(print(e),errors.append(str(e))))
    load(page,bundle)
    page.evaluate("""() => {
      window.jobs=[]; window.sent=[];
      window.fetch=async(url,opt={})=>{
        if(!url.startsWith('/api/cece/tasks?'))return new Response(null,{status:503});
        if(opt.body){
          sent.push(opt.body);
          const {action,schedule}=JSON.parse(opt.body);
          if(action==='create')jobs.push({id:'a',version:1,state:'active',schedule,next_at:'2030-01-07T00:00:00Z',source:schedule.snapshot?.source,asOf:schedule.snapshot?.asOf});
          if(action==='cancel')jobs=[];
        }
        return Response.json({items:jobs});
      }
    }""")
    def command(name):
        field=page.locator(".conv-input")
        field.fill("/"+name)
        field.press("Enter")
    command("reports")
    panel=page.locator(".report-desk")
    expect(panel).to_be_visible()
    def upload(ext,data):
        panel.locator("input[type=file]").set_input_files({"name":"example."+ext,"mimeType":"application/octet-stream","buffer":data})
    for fixture in [macro,oversize,traversal]:
        upload("xlsx",fixture)
        expect(panel.get_by_role("alert")).to_contain_text("unsafe")
    upload("xlsx",linked)
    expect(panel.get_by_role("alert")).to_contain_text("hyperlinks")
    upload("xlsx",unsafe)
    expect(panel.get_by_role("alert")).to_contain_text("formula")
    upload("xlsx",sample)
    panel.get_by_label("Confirm report").check()
    expect(panel).to_contain_text("PHP 100.00")
    for w,h in [(320,640),(844,390),(1366,768)]:
        page.set_viewport_size({"width":w,"height":h})
        assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    files={}
    for ext in ["xlsx","docx","pptx"]:
        with page.expect_download() as dl:
            panel.get_by_role("button",name="Download "+ext.upper()).click()
        path=Path(tmp)/("report."+ext)
        dl.value.save_as(path)
        files[ext]=path.read_bytes()
        check_file(ext,files[ext])
    panel.get_by_role("button",name="Schedule review").click()
    tasks=page.locator(".task-desk")
    expect(tasks).to_be_visible()
    tasks.locator('input[type=datetime-local]').fill("2030-01-07T08:00")
    tasks.get_by_label("Time zone",exact=True).fill("Asia/Manila")
    tasks.get_by_label("Repeat",exact=True).select_option("weekly")
    tasks.get_by_label("Approve encrypted snapshot").check()
    tasks.get_by_role("button",name="Create task").click()
    expect(tasks).to_contain_text("Upcoming")
    assert page.evaluate("sent.length===1 && !sent[0].includes('=test') && !sent[0].includes('Pat')")
    page.set_viewport_size({"width":320,"height":700})
    assert tasks.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    tasks.get_by_role("button",name="Cancel task").click()
    tasks.get_by_role("button",name="Confirm cancellation").click()
    expect(tasks).to_contain_text("No scheduled tasks")
    live=tasks.get_by_label("Refresh leads at each run")
    assert not live.is_checked()
    before=page.evaluate('sent.length')
    tasks.get_by_role('button',name='Set up daily 8 AM lead briefing').click()
    assert live.is_checked() and page.evaluate('sent.length')==before
    assert tasks.get_by_label('Repeat').input_value()=='daily'
    assert tasks.get_by_label('First local run').input_value().endswith('T08:00')
    assert tasks.get_by_label('Review name').input_value()=='Morning lead briefing'
    live.uncheck();assert not live.is_checked()
    live.check()
    tasks.get_by_role("button",name="Create task").click()
    expect(tasks).to_contain_text("Live lead briefing")
    assert page.evaluate("(()=>{const x=JSON.parse(sent.at(-1));return x.approve && x.schedule.briefing && !x.schedule.snapshot && x.schedule.repeat==='daily'})()")
    assert not live.is_checked() and tasks.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.evaluate("Object.assign(jobs[0],{last_at:'2026-12-13T00:00:00Z',result:'Lead briefing · Due today: PHP 90.00'})")
    tasks.get_by_role('button',name='Refresh tasks').click()
    expect(tasks).to_contain_text('PHP 90.00')
    expect(tasks.get_by_role('button',name='Clear last result')).to_be_visible()
    assert not tasks.get_by_role('button',name='Mark done').count()
    tasks.get_by_role('button',name='Review current leads and payments').click()
    expect(page.locator('.owner-today')).to_be_visible()
    page.keyboard.press("Escape")
    page.locator(".drawer-backdrop").wait_for(state="detached")
    command("reports")
    for ext,data in files.items():
        upload(ext,data)
        expect(panel).to_contain_text("example."+ext)
        expect(panel).to_contain_text("test" if ext=="xlsx" else "PHP 100.00")
    with zipfile.ZipFile(BytesIO(files["docx"])) as doc:
        buf=BytesIO()
        with zipfile.ZipFile(buf,"w") as out:
            for path in doc.namelist():
                body=doc.read(path)
                if path=="word/document.xml":
                    def tr(cells):
                        return "<w:tr>"+"".join("<w:tc><w:p><w:r><w:t>"+c+"</w:t></w:r></w:p></w:tc>" for c in cells)+"</w:tr>"
                    tbl="<w:tbl>"+tr(["Booking ID","Guest","Due","Total","Status"])+tr(["R1","Synthetic","2025-01-01","80","Open"])+"</w:tbl>"
                    body=body.replace(b"<w:body>",b"<w:body>"+tbl.encode())
                out.writestr(path,body)
    upload("docx",buf.getvalue())
    panel.locator("select").first.select_option("1")
    panel.get_by_label("Confirm report").check()
    expect(panel).to_contain_text("PHP 80.00")
    upload("csv",b"Retainer ID,Client,Due,Total,Paid,Currency\nAgency1,Example,2025-01-01,500,200,USD")
    expect(panel).to_contain_text("example.csv")
    panel.get_by_label("Confirm report").check()
    expect(panel).to_contain_text("USD 300.00")
    assert not errors,errors
    browser.close()
print("Office import, export, independent reopen, scheduling, cancellation and responsive layout passed")
