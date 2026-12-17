"""Offline workspace test. Run with python -B apps/web/test/layout/business_commands.py."""
import subprocess

from playwright.sync_api import sync_playwright
from workspace_layout import HERE, load

def check(page):
    page.evaluate("""() => {
      window.ops=[]; window.broken=false;window.revoked=false;
      window.twins=[{id:'one',version:'1',name:'Jordan',contact:'first@example.invalid',source:'Store',next:'2025-01-01',stage:'New'},
        {id:'two',version:'1',name:'Jordan',contact:'second@example.invalid',source:'Messenger',next:'2025-01-01',stage:'Qualified'}];
      window.fetch=async (url,opts={})=>{
        if(url.includes('/leads')&&opts.body){const d=JSON.parse(opts.body);Object.assign(twins.find(x=>x.id===d.id),d.item,{version:'edited'});return Response.json({ok:true})}
        ops.push(url);
        if(url.includes('/leads')&&!broken)return Response.json({spend:window.spend,items:[...twins.map(x=>revoked&&x.id==='two'?{...x,stage:'Do not contact',version:'2'}:x),{name:'Catering inquiry',stage:'New',next:'2025-01-01'},{name:'No date yet',stage:'New',next:''}, ...Array.from({length:4},(_,i)=>({name:'Future '+i,stage:'New',next:'2099-12-01'})),{name:'Opted out',stage:'Do not contact',next:'2024-01-01'}].map((x,i)=>({id:'qa'+i,version:'1',source:'Shop',...x}))});
        if(url.includes('/boards'))return Response.json({items:[{title:'Count guests',due:'2025-01-01',status:'Doing',zone:'UTC',reminder:'Reminder paused',priority:'High'},{title:'Finished job',status:'Done',zone:'UTC'}]});
        return new Response(null,{status:503});
      }
    }""")
    assert page.get_by_role('button',name='Open today').count(), 'No owner entry'
    page.get_by_role('button',name='Open today').click()
    panel=page.locator('.owner-today');panel.get_by_text('Catering inquiry',exact=True).wait_for()
    assert 'Opted out' not in panel.inner_text() and 'Finished job' not in panel.inner_text()
    assert 'Follow-ups · 4 need attention · 8 open' in panel.inner_text() and 'No date yet' in panel.inner_text(), panel.inner_text()
    assert 'Reminder paused' in panel.inner_text()
    for label,target in [('Deadlines:', 'today-boards'),('Follow-ups:', 'today-leads')]:
        panel.locator('.owner-daily').get_by_role('button',name=label).click()
        assert page.evaluate('document.activeElement.id')==target
    brief=panel.locator('.owner-daily')
    assert brief.count()==1 and 'Follow-ups: 3 overdue' in brief.inner_text() and 'Deadlines: 1 overdue' in brief.inner_text(),panel.inner_text()
    assert '1 without a date' in brief.inner_text()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert 'example.invalid' not in panel.inner_text()
    assert panel.locator('section').filter(has_text='Follow-ups').first.locator('div strong').first.inner_text()=='Jordan'
    review=panel.get_by_role('button',name='Review Jordan · Messenger',exact=True)
    assert review.count()==1, 'Cannot open an exact inquiry from Today'
    tip=panel.locator('.owner-priority')
    assert tip.count()==1 and 'Qualified' in tip.inner_text() and 'Messenger' in tip.inner_text()
    assert '1 of 1 open lead' in tip.inner_text()
    queue=panel.locator('.owner-overdue')
    assert queue.count()==1 and 'Qualified: 1' in queue.inner_text()
    desk=page.locator('.lead-desk')
    for stale in (False, True):
        if stale: page.evaluate('window.revoked=true')
        if stale: review.click()
        else: tip.get_by_role('button',name='Check this inquiry').click()
        if stale:
            desk.get_by_text('This follow-up is no longer active.').wait_for()
            assert not desk.locator('.lead-row').count() and not desk.get_by_text('English',exact=True).count()
        else:
            desk.get_by_text('second@example.invalid',exact=False).wait_for()
            assert desk.locator('.lead-row').count()==1 and 'first@example.invalid' not in desk.inner_text()
            desk.get_by_text('English',exact=True).click()
            desk.get_by_text('Draft only',exact=False).wait_for()
            page.evaluate("window.copied=false; Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{window.copied=true}}})")
            desk.get_by_text('Copy draft',exact=True).click()
            desk.get_by_text('Copied. Nothing sent.',exact=True).wait_for()
            assert page.evaluate('window.copied')
            page.evaluate('window.copied=false;window.revoked=true')
            desk.get_by_text('Copy draft',exact=True).click()
            desk.get_by_text('This follow-up is no longer active.').wait_for()
            assert not page.evaluate('window.copied'), 'Copied stale draft after opt-out'
            page.evaluate('window.revoked=false')
        desk.get_by_text('Show all leads',exact=True).click()
        assert desk.locator('.lead-row').count()>1
        if not stale: assert 'second@example.invalid' not in desk.locator('.lead-row').first.inner_text()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.keyboard.press('Escape');page.locator('.drawer-backdrop').wait_for(state='detached')
        page.get_by_role('button',name='Open today').click()
        panel.get_by_text('Catering inquiry',exact=True).wait_for()
    assert queue.count()==0, 'Opted out lead stayed in priority queue'
    page.evaluate("""()=>{for(let i=0;i<6;i++)twins.push({id:'bid'+i,name:'Same name',stage:'Offer',version:'1',next:'2025-02-0'+(i+1),campaign:'Winter',source:'Store',contact:'bid'+i+'@example.invalid'})}""")
    panel.get_by_text('Refresh',exact=True).click()
    queue.locator('summary').click()
    assert '6' in queue.inner_text() and 'Winter' in queue.inner_text() and 'example.invalid' not in queue.inner_text()
    queue.get_by_role('button',name='Show more').click()
    queue.get_by_role('button',name='Review follow-up').last.click()
    desk.get_by_text('bid5@example.invalid',exact=False).wait_for()
    assert desk.locator('.lead-row').count()==1
    page.keyboard.press('Escape');page.locator('.drawer-backdrop').wait_for(state='detached')
    page.evaluate("window.twins=twins.filter(x=>!x.id.startsWith('bid'))")
    page.get_by_role('button',name='Open today').click();panel.get_by_text('Catering inquiry',exact=True).wait_for()
    page.evaluate("""()=>twins.push({id:'sale' ,name:'Jordan',stage:'Won',version:'1',amount:'30000',currency:'PHP',paid:'10000',cost:'35000',source:'Store',contact:'sale@example.invalid'}, {id:'unknown',name:'Unknown',stage:'Won',version:'1',amount:'40000',currency:'USD',source:'Store'})""")
    panel.get_by_text('Refresh',exact=True).click()
    page.locator('.owner-priority').wait_for()
    finance=panel.locator('.owner-finance')
    finance.wait_for()
    assert finance.count()==1 and 'PHP 20,000.00' in finance.inner_text() and 'PHP 5,000.00' in finance.inner_text()
    assert 'overdue' not in finance.inner_text().lower() and 'example.invalid' not in finance.inner_text() and 'USD' not in finance.inner_text()
    for stale in (False,True):
        if stale:page.evaluate("Object.assign(twins.find(x=>x.id==='sale'),{paid:'30000',cost:'20000',version:'2'})")
        finance.get_by_role('button',name='Review sale').click()
        if stale:
            desk.get_by_text('Sale changed or no longer needs review. Refresh Today.',exact=True).wait_for()
            assert not desk.locator('.lead-row').count()
        else:
            desk.get_by_text('sale@example.invalid',exact=False).wait_for()
            assert desk.locator('.lead-row').count()==1 and not desk.get_by_text('English',exact=True).count()
            desk.get_by_role('button',name='Edit',exact=True).click();desk.locator('[name=paid]').fill('30000')
            desk.get_by_role('button',name='Save lead').click();desk.get_by_text('Lead updated.',exact=True).wait_for()
            assert desk.locator('.lead-row').count()==1 and 'Balance: PHP 0.00' in desk.inner_text(),desk.inner_text()
        page.keyboard.press('Escape');page.locator('.drawer-backdrop').wait_for(state='detached')
        page.get_by_role('button',name='Open today').click();panel.get_by_text('Catering inquiry',exact=True).wait_for()
    assert not finance.count()
    page.evaluate("""()=>twins.push({id:'past',contact:'late@example.invalid',name:'Late balance',stage:'Won',version:'1',amount:'30000',paid:'10000',currency:'PHP',paymentDue:'2025-01-01',source:'Store'}, {id:'check',name:'Missing payment',stage:'Won',version:'1',amount:'40000',paymentDue:'2025-01-01',currency:'USD',source:'Store'})""")
    panel.get_by_text('Refresh',exact=True).click();finance.get_by_text('Late balance',exact=False).wait_for()
    assert 'Overdue · PHP 20,000.00' in brief.inner_text() and 'Verify receipts: 1' in brief.inner_text()
    assert 'USD' not in brief.inner_text()
    assert 'Payment overdue · due 2025-01-01'  in finance.inner_text() and 'PHP 20,000.00' in finance.inner_text()
    assert 'Verify receipts' in finance.inner_text() and 'USD' not in finance.inner_text()
    finance.get_by_role('button',name='Review sale').first.click();desk.get_by_role('button',name='Edit',exact=True).click()
    assert desk.locator('[name=paymentDue]').input_value()=='2025-01-01'
    desk.locator('[name=paymentDue]').fill('2099-12-01');desk.get_by_role('button',name='Save lead').click()
    desk.get_by_text('Payment due 2099-12-01',exact=False).wait_for()
    page.keyboard.press('Escape');page.locator('.drawer-backdrop').wait_for(state='detached')
    page.get_by_role('button',name='Open today').click();finance.get_by_text('Missing payment',exact=False).wait_for()
    assert 'Late balance' not in finance.inner_text()
    page.keyboard.press('Escape');page.locator('.drawer-backdrop').wait_for(state='detached')
    page.evaluate("window.twins=twins.filter(x=>!['past','check'].includes(x.id))")
    page.get_by_role('button',name='Open today').click();panel.get_by_text('Catering inquiry',exact=True).wait_for()
    page.evaluate("""()=>{for(let i=0;i<5;i++)twins.push({id:'cost'+i,name:'Project '+i,stage:'Won',version:'1',amount:'30000',currency:'PHP',paid:'30000',cost:'35000',source:'Store'})}""")
    panel.get_by_text('Refresh',exact=True).click();finance.get_by_text('Sales to review · 5').wait_for()
    assert 'Recorded balance' not in finance.inner_text() and finance.locator('button').filter(has_text='Review sale').count()==3
    finance.get_by_text('Show more sales').click()
    assert finance.locator('button').filter(has_text='Review sale').count()==5
    page.evaluate("""()=>{window.spend={};for(const source of ['Store','Messenger']){
      twins.push({id:source,contact:source+'@example.invalid',stage:'Won',name:'Private buyer',version:'1',source,campaign:'Winter',currency:'PHP',amount:'30000',cost:'15000',paid:'30000'});
      spend[JSON.stringify([source,'Winter'])]={source,campaign:'Winter',basis:'a',saved:{amount:source==='Store'?'1000':'17000',currency:'PHP',basis:'a',version:'1'}}
    }}""")
    panel.get_by_text('Refresh',exact=True).click();panel.get_by_text('Catering inquiry',exact=True).wait_for()
    ads=panel.locator('.owner-campaigns')
    ads.wait_for()
    assert ads.count()==1 and 'PHP 2,000.00' in ads.inner_text() and 'Messenger' in ads.inner_text()
    assert 'Private buyer' not in ads.inner_text() and 'Store' not in ads.inner_text()
    page.evaluate("Object.values(spend)[1].basis='b'")
    ads.get_by_role('button',name='Review campaign').click()
    desk.get_by_text('Campaign records changed',exact=False).wait_for()
    assert desk.locator('article').count()==1 and 'Winter · Messenger' in desk.inner_text() and '2,000.00' not in desk.inner_text()
    desk.locator('.approach-results summary').click()
    desk.get_by_role('button',name='Review untagged outcomes').click()
    assert desk.locator('.lead-row').count()==1 and 'Messenger@example.invalid' in desk.inner_text()
    desk.get_by_role('button',name='Edit',exact=True).click()
    desk.locator('[name=approach]').select_option('Site visit')
    desk.get_by_role('button',name='Save lead').click()
    desk.get_by_text('No untagged outcomes left in this view.',exact=True).wait_for()
    desk.get_by_text('Back to campaigns',exact=True).click()
    desk.get_by_text('Show all campaigns',exact=True).click();assert 'Winter · Store' in desk.inner_text()
    page.keyboard.press('Escape');page.locator('.drawer-backdrop').wait_for(state='detached')
    page.get_by_role('button',name='Open today').click();ads.get_by_text('Check saved spend',exact=False).wait_for();assert 'PHP' not in ads.inner_text()
    page.evaluate('window.spend=null');panel.get_by_text('Refresh',exact=True).click();panel.get_by_text('Campaign spend unavailable',exact=True).wait_for()
    assert not ads.count() and panel.get_by_text('Catering inquiry',exact=True).count()
    page.evaluate("""()=>{let d=new Date();d.setDate(d.getDate()+1);twins.push({id:'upcoming',version:'1',name:'Next booking',source:'Store',stage:'Won',currency:'PHP',amount:'13000',paid:'3000',paymentDue:d.toLocaleDateString('sv-SE'),contact:'later@example.invalid'})}""")
    panel.get_by_text('Refresh',exact=True).click();brief.get_by_text('Next 7 days · PHP 10,000.00',exact=False).click()
    assert 'later@example.invalid' not in brief.inner_text() and 'Next booking' in brief.inner_text()
    brief.get_by_role('button',name='Review payment').click();desk.get_by_text('later@example.invalid',exact=False).wait_for()
    assert desk.locator('.lead-row').count()==1
    page.keyboard.press('Escape');page.locator('.drawer-backdrop').wait_for(state='detached')
    page.get_by_role('button',name='Open today').click();panel.get_by_text('Catering inquiry',exact=True).wait_for()
    page.evaluate("""()=>{for (const source of ['Messenger','Shop'])for(let i=0;i<20;i++)twins.push({id:source+i,version:'1',next:'',name:'Private '+source+i,contact:'secret'+i+'@example.invalid',source,campaign:'Launch',stage:i%10<(source==='Shop'?5:i<10?8:5)?'Won':'Lost',approach:i<10?'Phone call':'Site visit'})}""")
    panel.get_by_text('Refresh',exact=True).click()
    insight=panel.locator('.method-insight')
    insight.wait_for()
    assert 'Launch · Messenger' in insight.inner_text() and 'Shop' not in insight.inner_text()
    assert '8 of 10' in insight.inner_text() and '5 of 10' in insight.inner_text() and '30 percentage points' in insight.inner_text()
    assert 'Private' not in insight.inner_text() and 'example.invalid' not in insight.inner_text()
    for changed in (False,True):
        if changed:page.evaluate("twins.find(x=>x.id==='Messenger0').approach=undefined")
        insight.get_by_role('button',name='Compare methods').click()
        desk.get_by_text('Launch · Messenger',exact=True).wait_for()
        assert 'Saved spend is no longer available' not in desk.inner_text() and 'Launch · Shop' not in desk.inner_text()
        if changed:
            assert 'Comparison no longer available' in desk.inner_text() and '30 percentage points' not in desk.inner_text()
        else:
            desk.get_by_role('button',name='Review Phone call').click()
            assert desk.locator('.lead-row').count()==10 and 'Private Shop' not in desk.inner_text()
        page.keyboard.press('Escape');page.locator('.drawer-backdrop').wait_for(state='detached')
        page.get_by_role('button',name='Open today').click();panel.get_by_text('Catering inquiry',exact=True).wait_for()
    assert not insight.count()
    page.evaluate('window.broken=true');panel.get_by_text('Refresh',exact=True).click()
    panel.get_by_text('Follow-ups unavailable',exact=True).wait_for()
    assert 'Collections unavailable' in brief.inner_text() and 'Deadlines: 1 overdue' in brief.inner_text() and 'PHP' not in brief.inner_text()
    assert 'Count guests' in panel.inner_text() and not tip.count() and not finance.count()
    page.keyboard.press('Escape');page.locator('.drawer-backdrop').wait_for(state='detached')
    field=page.locator('.conv-input')
    for text in ['Show my daily briefing','Magkano ang sisingilin ko ngayon?', '/collections']:
        field.fill(text);field.press('Enter');panel.get_by_text('Daily briefing',exact=True).wait_for()
        page.keyboard.press('Escape');page.locator('.drawer-backdrop').wait_for(state='detached')
    field.fill('Ano ang gagawin ko ngayon?');field.press('Enter')
    panel.get_by_text('Count guests',exact=True).wait_for()
    assert page.evaluate('ops.every(u=>!u.includes("/chat"))')
    print('Today, partial data, privacy, task state, Taglish navigation OK',page.viewport_size)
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