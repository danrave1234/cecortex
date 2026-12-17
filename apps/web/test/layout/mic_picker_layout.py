"""Offline regression for the orb and microphone opening the same anchored picker."""
import subprocess

from playwright.sync_api import expect, sync_playwright
from workspace_layout import HERE, load


def check(browser, bundle, width, height, motion):
    page = browser.new_page(viewport={"width": width, "height": height},
                            reduced_motion=motion, service_workers="block")
    page.set_default_timeout(4000)
    page.route("**/*", lambda r: r.fulfill(content_type="text/html", body='<!doctype html><div id="root"></div>')
               if r.request.resource_type == "document" else r.abort())
    page.add_init_script("Object.defineProperty(navigator,'mediaDevices',{value:undefined})")
    load(page, bundle, "?mock-mic-options")
    page.evaluate("""async () => {
        await Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations === 1)
            .map(a => a.finished.catch(() => {})));
        window.voiceQA = true;
        window.listens = [];
        window.geometry = () => ['.cece-orb-stage', '.focus-stage canvas[data-ambient]', '.cece-caption-slot',
          '.conversation-bar', '.chat-starters'].map(selector => {
            const r = document.querySelector(selector)?.getBoundingClientRect();
            return r ? [r.x, r.y, r.width, r.height] : null;
        });
    }""")
    baseline = page.evaluate("geometry()")
    picker = page.get_by_role("group", name="Choose microphone")
    for selector in [".orb-button", ".conv-mic-btn"]:
        trigger = page.locator(selector)
        trigger.click()
        expect(picker).to_be_visible()
        assert page.evaluate("geometry()") == baseline, (width, selector, baseline, page.evaluate("geometry()"))
        assert picker.evaluate("""async el => {
            await Promise.all(el.getAnimations().map(a => a.finished));
            const r = el.getBoundingClientRect();
            return r.top >= 0 && r.bottom <= document.querySelector('.conversation-bar').getBoundingClientRect().top
                && r.left >= 0 && r.right <= innerWidth;
        }""")
        expect(picker.get_by_text("Use credits once")).to_be_visible()
        if width == 740:
            assert picker.evaluate("el => el.scrollHeight <= el.clientHeight")
        if selector == ".orb-button":
            picker.get_by_role("button", name="Cancel microphone selection").click()
        else:
            page.keyboard.press("Escape")
        expect(picker).to_be_hidden()
        expect(trigger).to_be_focused()
        assert page.evaluate("geometry()") == baseline
        assert page.evaluate("listens.length") == 0
    page.locator(".conv-mic-btn").click()
    page.locator(".conv-input").click()
    expect(picker).to_be_hidden()
    expect(page.locator(".conv-input")).to_be_focused()
    assert page.evaluate("geometry()") == baseline
    page.close()
    print(width, height, motion, "stable")


if __name__ == "__main__":
    script = subprocess.check_output(["node", str(HERE / "workspace.fixture.cjs")]).decode()
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome")
        for size in [(1366, 768), (390, 844), (320, 640), (740, 320)]:
            for preference in ("no-preference", "reduce"):
                check(chrome, script, *size, preference)
        chrome.close()
