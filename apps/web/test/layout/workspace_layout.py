"""Run with python -B apps/web/test/layout/workspace_layout.py (Playwright and Chrome)."""
from pathlib import Path
import subprocess

from playwright.sync_api import sync_playwright


HERE = Path(__file__).resolve().parent
SRC = HERE.parents[1] / "src"
SIZES = [(360, 800), (390, 844), (430, 932), (768, 1024), (844, 390), (1366, 768), (1920, 1080)]
CSS = ":root { --font-sans: system-ui; }\n" + "\n".join(
    (SRC / name).read_text(encoding="utf-8") for name in ("app/globals.css", "components/CeceCall.css")
)


def load(page, script, query=""):
    page.goto("https://workspace.test/app" + query)
    page.add_style_tag(content=CSS)
    page.evaluate(script)
    page.wait_for_function("document.querySelector('.conversation-bar')?.offsetHeight > 0", polling=50, timeout=12000)


def measure(page):
    return page.evaluate("""() => {
      const rect = selector => {
        const {left,top,right,bottom,width,height} = document.querySelector(selector).getBoundingClientRect();
        return {left,top,right,bottom,width,height};
      };
      return {
        width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight,
        header: rect('.voice-topbar'), orb: rect('.orb-canvas'), bar: rect('.conversation-bar'),
        mic: rect('.conv-mic-btn'), input: rect('.conv-input'),
        trailing: rect('.conv-ring-btn, .conv-send-btn'),
        mainOverflow: document.querySelector('.cece-main').scrollWidth > document.querySelector('.cece-main').clientWidth,
      };
    }""")


def geometry(page, w, h):
    page.set_viewport_size({"width": w, "height": h})
    box = measure(page)
    errors = []
    if box["width"] > w or box["height"] > h:
        errors.append(f'document {box["width"]}x{box["height"]}')
    if box["mainOverflow"]:
        errors.append("horizontal scroll in main")
    for name in ("bar", "mic", "input", "orb", "trailing"):
        b = box[name]
        if min(b["left"], b["top"]) < 0 or b["right"] > w or b["bottom"] > h or b["width"] <= 0:
            errors.append(f"{name} outside viewport")
    for name in ("mic", "input", "trailing"):
        if any(box[name][side] < box["bar"][side] for side in ("left", "top")) or any(
                box[name][side] > box["bar"][side] for side in ("right", "bottom")):
            errors.append(f"{name} outside composer")
    if box["orb"]["bottom"] > box["bar"]["top"]:
        errors.append("orb overlaps composer")
    if box["orb"]["top"] < box["header"]["bottom"]:
        errors.append("orb overlaps header")
    if box["orb"]["width"] < min(260, h * 0.4) or abs(box["orb"]["width"] - box["orb"]["height"]) > 1:
        errors.append("orb too small or distorted")
    if box["header"]["height"] > (114 if w <= 1120 else 56):
        errors.append("unexpected header wrap")
    if not page.locator('.lens-ribbon').is_visible() or page.locator('.studio-desk').is_visible():
        errors.append("wrong resting workspace")
    if not page.locator('.voice-topbar').evaluate("""el => {
        const controls = [...el.querySelectorAll('button,a')].filter(b=>b.offsetWidth);
        return controls.every(c=>{
          const r=c.getBoundingClientRect();
          return r.height>=44 && r.left>=0 && r.right<=innerWidth+1 && c.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
    }"""):
        errors.append("header actions overlap or are too short")
    print(f'{w}x{h}  header {box["header"]["height"]:.0f}  orb bottom {box["orb"]["bottom"]:.0f}'
          f'  composer {box["bar"]["top"]:.0f}..{box["bar"]["bottom"]:.0f}'
          f'  mic bottom {box["mic"]["bottom"]:.0f}  {", ".join(errors) or "OK"}')
    return errors


def navigation(page):
    toggle = page.get_by_role("button", name="Settings",exact=True)
    panel = page.locator('#workspace-settings')
    assert toggle.get_attribute('aria-expanded') == 'false' and not panel.is_visible()
    toggle.press('Enter')
    panel.wait_for()
    assert page.locator('.settings-trigger').get_attribute('aria-expanded') == 'true'
    assert not page.locator('.voice-topbar').is_visible() and not page.locator('.conv-input').is_visible()
    assert panel.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    page.wait_for_function("document.activeElement.id === 'workspace-settings'", timeout=1600)
    page.keyboard.press('Tab')
    assert panel.evaluate("el => el.contains(document.activeElement)")
    picker = panel.get_by_label('Settings category', exact=True)
    if picker.is_visible():
        picker.select_option('accountSettings')
    else:
        panel.get_by_role('button', name='Account & app').click()
    for selector in ['a[href="/app/account"]','a[href="/admin"]','a[href="/pricing"]','a[href="/download"]','form[action="/auth/signout"] button']:
        item = panel.locator(selector)
        item.scroll_into_view_if_needed()
        assert item.evaluate("""el => {
          const b = el.getBoundingClientRect();
          return b.height>=44 && b.left>=0 && b.top>=0 && b.right<=innerWidth+1 && b.bottom<=innerHeight &&
            el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
        }"""), selector
    item.focus()
    page.keyboard.press('Escape')
    panel.wait_for(state='detached')
    assert toggle.evaluate('el => el === document.activeElement')
    for label in ['Open today', 'Notes', 'Boards', 'Memory']:
        page.locator('.lens-ribbon').get_by_role('button', name=label, exact=True).click()
        desk = page.locator('.studio-desk')
        desk.wait_for()
        if label == 'Boards':
            for sub in ['Calendar','Automation','Reports']:
                assert desk.get_by_role('button', name=sub, exact=True).is_visible()
        desk.get_by_role('button',name='Return Cece to center stage',exact=True).click()
        desk.wait_for(state='detached')


def cards(page):
    # Layout-only content. Exercise an overflowing column without submitting a message.
    page.evaluate("""() => {
        const column = document.querySelector('.action-cards-left');
        for (let i = 0; i < 12; i++) {
          const card = document.createElement('article');
          card.className = 'action-card';
          card.textContent = 'Sample note ' + (i + 1);
          column.append(card);
        }
    }""")
    before = measure(page)
    last = page.locator(".action-card").last
    last.scroll_into_view_if_needed()
    assert last.bounding_box()["y"] + last.bounding_box()["height"] <= before["bar"]["top"]
    assert measure(page)["bar"] == before["bar"]
    assert page.evaluate("document.querySelector('.cece-main').scrollTop > 0 && window.scrollY === 0")


def main():
    script = subprocess.check_output(["node", str(HERE / "workspace.fixture.cjs")]).decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--disable-background-networking"])
        errors = []

        def record(error):
            print("Fixture error", error)
            errors.append(str(error))

        def serve(route):
            if route.request.resource_type == "document":
                route.fulfill(content_type="text/html", body=(
                    '<!doctype html><meta charset="utf-8">'
                    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
                    '<div id="root"></div>'))
            elif route.request.url == "https://workspace.test/brand/cecortex-logo.svg":
                route.fulfill(path=SRC.parent / "public/brand/cecortex-logo.svg")
            else:
                route.abort()

        for mobile in (False, True):
            page = browser.new_page(reduced_motion="reduce", service_workers="block", is_mobile=mobile, has_touch=mobile)
            page.set_default_timeout(8000)
            page.on("pageerror", record)
            page.route("**/*", serve)
            page.add_init_script("Object.defineProperty(navigator, 'mediaDevices', {value: undefined})")
            load(page, script)
            for w, h in SIZES:
                if (w <= 1080) == mobile:
                    errors.extend(geometry(page, w, h))
            if not mobile:
                navigation(page)
                page.close()
        assert not errors, errors
        for width, height in [(320, 690), (360, 800), (844, 390)]:
            page.set_viewport_size({"width": width, "height": height})
            navigation(page)
        page.set_viewport_size({"width":360,"height":800})
        cards(page)
        load(page, script, "?member")
        page.evaluate("""() => {
          document.documentElement.dataset.nativeApp = 'true';
          document.documentElement.style.setProperty('--safe-area-inset-bottom', '24px');
          document.documentElement.style.setProperty('--safe-area-inset-top', '20px');
        }""")
        assert not geometry(page, 360, 800)
        assert measure(page)["bar"]["bottom"] <= 776
        page.get_by_role('button',name='Settings',exact=True).click()
        page.get_by_label('Settings category',exact=True).select_option('accountSettings')
        assert page.locator('a[href="/admin"], a[href="/download"]:visible, a[href="/pricing"]:visible, a[href="/"]:visible').count() == 0
        assert page.locator('a[href="/app/account"]').is_visible()
        assert page.evaluate("window.__ceceNativeBack()")
        page.locator(".conv-input").fill("A draft")
        assert page.locator(".conv-send-btn").is_visible()
        assert not geometry(page, 360, 800)
        assert not errors, errors
        print("Compact navigation, role visibility, native back, safe areas, cards and typed composer OK")
        browser.close()


if __name__ == "__main__":
    main()
