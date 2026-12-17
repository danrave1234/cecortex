"""Offline workspace test. Run with python -B apps/web/test/layout/lead_desk.py."""
import subprocess

from playwright.sync_api import sync_playwright
from workspace_layout import HERE, load


def check(page):
    field = page.locator(".conv-input")
    page.evaluate("""() => {
      window.leads=[];window.posts=0;window.entry={source:'Store',campaign:'Holiday',basis:'b1'};
      window.fetch=async(url,opts={})=>{
        if(!url.startsWith('/api/cece/leads?')) {if(opts.method==='POST')posts++;return new Response(null,{status:503})}
        if(!opts.body)return Response.json({items:leads,spend:{[JSON.stringify(['Store','Holiday'])]:entry}});
        const d=JSON.parse(opts.body);
        if(d.spend){if(!window.ignoreSpend){if(d.spend.remove)delete entry.saved;else entry.saved={...d.spend,version:'saved1'}}return Response.json({ok:true})}
        if(d.items){leads.push(...d.items.map((row,i)=>({...row,id:String(leads.length+i+1),version:'1'})));return Response.json({added:d.items.length,skipped:0})}
        leads=leads.map(l=>l.id===d.id?{...l,...d.item,version:'2'}:l);return Response.json({ok:true});
      };
    }""")
    field.fill('/leads');field.press('Enter')
    page.locator('.studio-desk').wait_for()
    assert page.locator('.lead-desk').count()==1,'Missing lead desk'
    def click(name): page.get_by_role('button',name=name,exact=True).click()
    click('Import CSV')
    page.locator('.lead-desk input[type=file]').set_input_files({'name':'leads.csv','mimeType':'text/csv','buffer':b'full_name,phone_number,campaign_name,property\nAna Reyes,09175551234,June,Unit 7\nAna Reyes,09175551234,June,Unit 7'})
    page.get_by_text('1 ready',exact=False).wait_for()
    assert page.evaluate('leads.length')==0
    click('Import 1 lead');page.locator('.lead-row').wait_for()
    assert '1 needs attention · 1 lead' in page.locator('.lead-desk').inner_text() and '1 leads' not in page.locator('.lead-desk').inner_text()
    click('Taglish');page.get_by_text('Salamat po',exact=False).first.wait_for()
    click('Edit');page.locator('.lead-desk select[name=stage]').select_option('Viewing');click('Save lead')
    page.wait_for_function("leads[0].stage==='Viewing'")
    click('By campaign');page.get_by_text('1 appointment',exact=False).first.wait_for()
    click('All');click('Edit');page.locator('.lead-desk select[name=stage]').select_option('Do not contact');click('Save lead');page.wait_for_function("leads[0].stage==='Do not contact'")
    page.get_by_text('Do not contact',exact=True).first.wait_for()
    assert page.get_by_role('button',name='Taglish').count()==0
    click('Import CSV')
    page.get_by_label('Lead file').set_input_files({
        'name':'suppression.csv','mimeType':'text/csv',
        'buffer':b'Name,Email,Service,Status\nAna,09175551234,Buffet,New\nNia,n@example.test,Lunch,New\nNia,n@example.test,Lunch,Unsubscribed'})
    page.get_by_text('1 ready',exact=False).wait_for()
    assert '2 duplicates' in page.locator('.lead-desk').inner_text()
    assert 'Do not contact' in page.locator('.lead-desk article').inner_text()
    click('Cancel')
    click('Due now');page.wait_for_function("!document.querySelector('.lead-row')")
    assert page.evaluate("posts===0 && !JSON.stringify(localStorage).includes('Ana Reyes')")
    click('All');click('Add lead')
    assert page.locator('[name=source]').input_value() == 'Other'
    assert page.get_by_label('Product or service', exact=True).is_visible()
    page.locator('[name=name]').fill('Sam');page.locator('[name=contact]').fill('sam@example.test');click('Save lead')
    page.wait_for_function('leads.length===2')
    for width in [320,360,390,1366]:
        page.set_viewport_size({'width':width,'height':800});page.wait_for_timeout(400)
        assert page.evaluate("[...document.querySelectorAll('.lead-desk,.studio-desk-body')].every(e=>e.scrollWidth<=e.clientWidth+1)"),width
    page.evaluate("""()=>{window.leads=['Won','Lost','Offer','Do not contact','New','New'].map((stage,i)=>({...leads[1],id:String(i),name:'QA '+i,stage,source:i===4?'Instagram':'Store',campaign:i===5?'Holiday Plus':'Holiday',next:'2025-01-01'}))}""")
    click('Refresh');page.locator('.lead-row').filter(has_text='QA 5').wait_for();click('By campaign')
    desk=page.locator('.lead-desk')
    assert '50% won' in desk.inner_text() and 'No closed leads' in desk.inner_text(),desk.inner_text()
    card=desk.locator('article').filter(has_text='50% won')
    assert '1 opted out' in card.inner_text() and '1 overdue' in card.inner_text()
    card.get_by_role('button',name='Review overdue').click()
    assert desk.locator('.lead-row').count()==1 and 'QA 2' in desk.locator('.lead-row').inner_text()
    click('Back to campaigns')
    desk.get_by_label('Find leads').fill('QA 1')
    assert '0% won' in desk.inner_text() and '50% won' not in desk.inner_text()
    assert 'Filtered' in desk.inner_text() and 'Small sample' in desk.inner_text()
    click('View outcomes')
    assert desk.locator('.lead-row').count()==1 and 'QA 1' in desk.locator('.lead-row').inner_text()
    click('Back to campaigns')
    assert desk.get_by_label('Find leads').input_value()=='QA 1'
    desk.get_by_label('Find leads').fill('')
    assert 'Missing sale amounts: 1' in card.inner_text()
    card.get_by_role('button',name='View outcomes').click()
    desk.locator('.lead-row').filter(has_text='QA 0').get_by_role('button',name='Edit').click()
    desk.locator('[name=approach]').select_option('Personalized quote')
    desk.locator('[name=amount]').fill('12500.50');desk.locator('[name=currency]').select_option('PHP')
    desk.locator('[name=paid]').fill('13000');click('Save lead')
    assert 'exceed' in desk.get_by_role('alert').inner_text()
    desk.locator('[name=paid]').fill('5000');desk.locator('[name=cost]').fill('8000');click('Save lead')
    desk.get_by_text('PHP 12,500.50',exact=False).first.wait_for();click('Back to campaigns')
    assert 'PHP 12,500.50' in card.inner_text() and 'Missing sale amounts' not in card.inner_text()
    outcomes=card.locator('.approach-results')
    outcomes.locator('summary').click()
    assert '1 of 2 closed' in outcomes.inner_text() and 'Personalized quote' in outcomes.inner_text()
    assert '1 won · 0 lost' in outcomes.inner_text() and 'Small sample' in outcomes.inner_text()
    outcomes.get_by_role('button',name='Review Personalized quote').click()
    assert desk.locator('.lead-row').count()==1 and 'QA 0' in desk.locator('.lead-row').inner_text()
    assert 'Personalized quote' in desk.locator('.lead-row').inner_text()
    click('Back to campaigns')
    outcomes.locator('summary').click()
    outcomes.get_by_role('button',name='Review untagged outcomes').click()
    assert desk.locator('.lead-row').count()==1 and 'QA 1' in desk.locator('.lead-row').inner_text()
    desk.locator('.lead-row').get_by_role('button',name='Edit').click()
    desk.locator('[name=approach]').select_option('Phone call');click('Save lead')
    desk.get_by_text('No untagged outcomes left in this view.',exact=True).wait_for()
    click('Back to campaigns')
    assert '2 of 2 closed' in outcomes.inner_text()
    outcomes.locator('summary').click()
    assert 'Phone call' in outcomes.inner_text() and not outcomes.get_by_role('button',name='Review untagged outcomes').count()
    assert 'Collected less direct costs: PHP -3,000.00' in card.inner_text()
    assert 'Balance: PHP 7,500.50' in card.inner_text() and 'After direct costs: PHP 4,500.50' in card.inner_text()
    card.get_by_text('Check ad spend',exact=True).click()
    spend=card.get_by_label('Total ad spend (PHP)');spend.fill('5000')
    assert 'Shortfall: PHP 499.50' in card.inner_text() and 'Collections after costs and ads: PHP -8,000.00' in card.inner_text()
    spend.fill('-1');assert 'Shortfall:' not in card.inner_text() and 'nonnegative' in card.inner_text()
    spend.fill('4500.50');assert 'Exactly covers' in card.inner_text()
    desk.get_by_label('Find leads').fill('QA 0');assert not desk.get_by_text('Check ad spend',exact=True).count()
    desk.get_by_label('Find leads').fill('');card.get_by_text('Check ad spend',exact=True).click();assert spend.input_value()==''
    card.get_by_role('button',name='Review balances').click()
    assert desk.locator('.lead-row').count()==1 and 'QA 0' in desk.inner_text()
    click('Edit');desk.locator('[name=paid]').fill('12500.50');click('Save lead');desk.get_by_text('No matches.').wait_for();click('Back to campaigns')
    assert 'Balance: PHP 0.00' in card.inner_text() and 'Review balances' not in card.inner_text()
    card.get_by_text('Check ad spend',exact=True).click();spend.fill('4000')
    assert 'Sales after direct costs and ads: PHP 500.50' in card.inner_text()
    for width in [320,390,1366]:
        page.set_viewport_size({'width':width,'height':800});page.wait_for_timeout(250)
        assert desk.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    page.evaluate('window.ignoreSpend=true');click('Save ad spend');desk.get_by_text('Could not verify saved spend. Refresh before retrying.').wait_for()
    page.evaluate('window.ignoreSpend=false');click('Refresh');card.get_by_text('Check ad spend',exact=True).click();spend.fill('4000');click('Save ad spend')
    desk.get_by_text('Ad spend saved.',exact=True).wait_for();click('Refresh');card.get_by_text('Check ad spend',exact=True).click()
    assert spend.input_value()=='4000' and 'Saved ad spend: PHP 4,000.00' in card.inner_text()
    page.evaluate('entry.basis="b2"');click('Refresh');card.get_by_text('Check ad spend',exact=True).click()
    assert spend.input_value()=='' and 'Campaign records changed' in card.inner_text() and 'Sales after direct costs and ads' not in card.inner_text()
    click('Remove ad spend');click('Confirm removal');desk.get_by_text('Ad spend removed.',exact=True).wait_for();assert not page.evaluate('!!entry.saved')
    print('Lead review, duplicate preview, import, editing, opt-out, draft, reporting, manual entry, widths OK')

def check_profile(page, bundle, profile, realty):
    # Supply only the workspace settings response before the console mounts.
    page.goto("https://workspace.test/app")
    from workspace_layout import CSS
    page.add_style_tag(content=CSS)
    page.evaluate("""profile => {
      window.posts=0;
      const offlineFetch=async(url,opts={})=>{
        if(opts.method==='POST')posts++;
        if(url.startsWith('/api/cece/workspace-settings?'))
          return Response.json({settings:{businessProfile:profile}});
        if(url.startsWith('/api/cece/leads?'))
          return Response.json({items:[{id:'qa',version:'1',name:'QA Banquet Example',
            contact:'banquet@example.invalid',source:'Facebook Ads',campaign:'June',
            stage:'Viewing',notes:'Confirm 60 guests',property:'Unit 7',budget:'',next:'',externalId:''}]});
        return new Response(null,{status:503});
      };
      // Keep the fixture's default 503 stub from replacing the profile mock.
      Object.defineProperty(window,'fetch',{get:()=>offlineFetch,set:()=>{}});
    }""", profile)
    page.evaluate(bundle)
    field = page.locator('.conv-input')
    field.fill('/leads')
    field.press('Enter')
    desk = page.locator('.lead-desk')
    def click(label): desk.get_by_role('button', name=label, exact=True).click()
    stage = 'Viewing' if realty else 'Appointment'
    desk.get_by_text(stage, exact=True).wait_for()
    desk.get_by_label('Find leads').fill(stage)
    for language in ['English','Taglish']:
        click(language)
        text = desk.locator('.lead-row p').inner_text().lower()
        if realty:
            assert 'viewing' in text and 'unit 7' in text
        else:
            assert '60' in text and 'venue' in text and ('date' in text or 'petsa' in text)
            assert all(word not in text for word in ['property','viewing','unit 7','move-in','confirm 60','deposit'])
        assert desk.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    click('By campaign')
    desk.get_by_text('1 '+stage.lower(), exact=False).first.wait_for()
    click('All')
    click('Edit')
    assert desk.get_by_label('Property or area' if realty else 'Event or service',exact=True).input_value()=='Unit 7'
    assert desk.locator('select[name=stage]').input_value()=='Viewing'
    assert page.evaluate("posts===0")
    click('Cancel')
    click('Import CSV')
    page.get_by_label('Lead file').set_input_files({
        'name':'opt-out.csv','mimeType':'text/csv',
        'buffer':b'Name,Email,Stage\nQA,banquet@example.invalid,Do not contact'})
    assert 'Check opt-outs' in desk.get_by_role('alert').inner_text()
    assert desk.get_by_role('button',name='Import 1 lead').count()==0
    assert page.evaluate("posts===0")
    print('Profile, stage search, draft languages, analytics and edit OK:', profile)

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
        page.set_viewport_size({'width':320,'height':740})
        check_profile(page, bundle, 'Cebu corporate catering and events', False)
        check_profile(page, bundle, 'Real estate brokerage', True)
        browser.close()
