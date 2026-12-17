"""Offline public-site checks. Run against an isolated production build with loopback auth."""
import json
import os
import struct
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree

from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright

PORT = int(os.environ.get("LAUNCH_PORT", "43721"))
BASE = f"http://127.0.0.1:{PORT}"
SITE = os.environ.get("SITE_URL", "https://cecortex.vercel.app").rstrip("/")
SIGNUP = "/login?mode=signup"
CAMPAIGN = "?utm_source=group&utm_campaign=organic&fbclid=demo"
PAGES = {
    "/ai-business-assistant", "/ai-assistant-philippines", "/for-online-sellers", "/for-freelancers",
    "/for-salons", "/for-catering", "/voice-assistant", "/customer-memory", "/pricing", "/guides",
}
PUBLIC = PAGES | {"/", "/download", "/privacy", "/terms", "/data-deletion"}


def get(path, status=200):
    assert path.startswith("/") and not path.startswith("//")
    client = HTTPConnection("127.0.0.1", PORT, timeout=12)
    try:
        client.request("GET", path)
        response = client.getresponse()
        body = response.read()
        assert response.status == status, (path, response.status)
        return response.headers, body
    finally:
        client.close()


def raw_checks():
    sitemap = ElementTree.fromstring(get("/sitemap.xml")[1])
    locs = [entry.text for entry in sitemap.findall(".//{*}loc")]
    assert sorted(locs) == sorted(SITE + path for path in PUBLIC), locs
    robots = get("/robots.txt")[1].decode().splitlines()
    assert "Sitemap: " + SITE + "/sitemap.xml" in robots
    for path in ["/app", "/admin", "/auth", "/api", "/login", "/account"]:
        assert "Disallow: " + path in robots
    titles, descriptions, urls, assets, links = set(), set(), set(), set(), set()
    for path in sorted(PUBLIC):
        headers, body = get(path + CAMPAIGN)
        doc = BeautifulSoup(body.decode(), "html.parser")
        assert len(doc.select("h1")) == 1, path
        assert len(doc.select("head link[rel=canonical]")) == 1, path
        canonical = doc.select_one('link[rel=canonical]')["href"]
        assert canonical.rstrip("/") == (SITE + path).rstrip("/"), (path, canonical)
        assert "noindex" not in headers.get("X-Robots-Tag", "")
        def meta(name):
            tags = doc.select(f'head meta[name="{name}"],head meta[property="{name}"]')
            assert len(tags) == 1, (path, name)
            return tags[0]["content"]
        assert meta("robots") == "index, follow"
        assert meta("og:url") == canonical
        assert meta("og:title") == meta("twitter:title") == doc.title.get_text()
        assert meta("og:description") == meta("twitter:description") == meta("description")
        assert meta("twitter:card") == "summary_large_image"
        assert meta("og:image") == meta("twitter:image") == SITE + "/brand/cece-share.png"
        assert meta("og:image:width") == "1200" and meta("og:image:height") == "630"
        assert "Cece" in meta("og:image:alt")
        titles.add(doc.title.get_text())
        descriptions.add(meta("description"))
        urls.add(canonical)
        refs = {a["href"] for a in doc.select("a[href]")}
        if path in PAGES | {"/"}:
            assert SIGNUP in refs
            schema = json.loads(doc.select_one('script[type="application/ld+json"]').string)
            assert schema["url"].rstrip("/") == canonical.rstrip("/")
            assert schema["description"] == meta("description")
        if path == "/":
            assert PAGES <= refs
        for href in refs:
            if href.startswith("#"):
                assert doc.find(id=href[1:]), (path, href)
            if href.startswith("/"):
                links.add(href)
        if path in {"/pricing", "/"}:
            mail = [unquote(v) for v in refs if v.startswith("mailto:danravekeh123@gmail.com?subject=Add")]
            assert len(mail) == 3 and all(any(v in m for m in mail) for v in ["₱100 ", "₱500 ", "₱1,000 "])
        assets.update(i["src"] for i in doc.select("img[src]") if i["src"].startswith("/"))
    assert len(urls) == len(titles) == len(descriptions) == 15
    for href in links - PUBLIC:
        if href == "/app":
            headers, _ = get(href, 307)
            assert "/login" in headers["location"] and "noindex" in headers["X-Robots-Tag"]
        else:
            headers, body = get(href)
            assert "noindex" in headers["X-Robots-Tag"]
            doc = BeautifulSoup(body, "html.parser")
            assert not doc.select("link[rel=canonical]")
            assert "noindex" in doc.select_one('meta[name="robots"]')["content"]
            if href == SIGNUP:
                assert doc.select_one("#signup-email") and doc.select_one("#signup-password")
    for path in assets:
        assert get(path)[0]["content-type"].startswith("image/")
    headers, png = get("/brand/cece-share.png")
    assert headers["content-type"].startswith("image/png")
    assert png[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">II", png[16:24]) == (1200, 630)
    for path in ["/missing-launch-page", "/guides/not-a-guide"]:
        doc = BeautifulSoup(get(path, 404)[1], "html.parser")
        assert not doc.select("link[rel=canonical]") and doc.select('meta[name=robots][content*=noindex]')
    print(f"Raw HTML OK, 15 unique pages, {len(links)} local destinations, {len(assets)} inline image paths, "
          f"1200x630 PNG ({len(png)} bytes), sitemap, robots, signup and 404s")


def browser_checks(browser, width, js):
    context = browser.new_context(viewport={"width":width,"height":800}, java_script_enabled=js,
                                  reduced_motion="reduce",service_workers="block")
    page = context.new_page()
    errors = []
    page.set_default_timeout(6500)
    def intercept(route):
        request = route.request
        if (urlsplit(request.url).netloc != f"127.0.0.1:{PORT}" or "/api/" in request.url or request.method != "GET"):
            errors.append(request.resource_type)
            route.abort()
        else:
            # Fetch local documents through the test transport so the browser receives the server HTML directly.
            if request.resource_type == "document":
                response = route.fetch(max_redirects=0)
                route.fulfill(response=response)
            else:
                route.continue_()
    context.route("**/*",intercept)
    page.on("pageerror",lambda error: errors.append(str(error)[:120]))
    page.on("response",lambda response: errors.append(response.status) if response.status>=400 else None)

    def fit():
        page.evaluate("document.fonts.ready")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), page.url
        assert page.locator("h1").is_visible(), page.url
        assert page.evaluate("document.getAnimations().filter(a=>a.playState==='running').length===0"), page.url

    def capture(label):
        if js and os.environ.get("LAUNCH_EVIDENCE"):
            file = Path(os.environ["LAUNCH_EVIDENCE"]) / f"{label}-{width}.png"
            page.screenshot(path=str(file),animations="disabled")

    page.goto(BASE+"/"+CAMPAIGN)
    fit()
    capture("home")
    if js:
        toggle = page.locator(".ccx-motion")
        assert not toggle.is_visible()
        page.emulate_media(reduced_motion="no-preference")
        toggle.click()
        page.get_by_text("Resume motion", exact=True).wait_for()
        wave = page.locator(".ccx-scene canvas")
        page.wait_for_timeout(180)
        pixels = wave.evaluate("c=>c.toDataURL()")
        page.wait_for_timeout(180)
        assert pixels == wave.evaluate("c=>c.toDataURL()")
        toggle.click()
        page.wait_for_timeout(250)
        assert pixels != wave.evaluate("c=>c.toDataURL()")
        page.emulate_media(reduced_motion="reduce")
    page.locator('.ccx-start a[href="#examples"]').click()
    shop = page.locator("#scene-shop")
    assert shop.is_checked() and page.locator(".scene-shop").is_visible()
    shop.focus()
    page.keyboard.press("ArrowRight")
    assert page.locator("#scene-salon").is_checked()
    page.keyboard.press("Tab")
    assert page.locator(".scene-salon summary").evaluate("e=>document.activeElement===e")
    page.keyboard.press("Enter")
    assert page.get_by_text("Draft only. No message sent or appointment booked.").is_visible()
    page.locator('label[for="scene-shop"]').click()
    page.locator(".scene-shop summary").click()
    assert page.get_by_text("Draft only. No message sent or refund issued.").is_visible()
    fit()
    page.locator(".ccx-nav-links a[href='/pricing']").click()
    page.wait_for_url(BASE+"/pricing")
    fit()
    capture("pricing")
    page.reload()
    page.locator('.launch-intro a[href="/login?mode=signup"]').click()
    page.wait_for_url(BASE+SIGNUP)
    page.locator("#signup-email").wait_for()
    page.locator("#signup-password").wait_for()
    assert page.get_by_role("button",name="Create account",exact=True).is_visible()
    page.go_back()
    page.wait_for_url(BASE+"/pricing")
    page.get_by_role("navigation",name="Main",exact=True).get_by_text("Guides",exact=True).click()
    page.wait_for_url(BASE+"/guides")
    page.reload()
    fit()
    page.locator('.launch-intro a[href="/login?mode=signup"]').click()
    page.wait_for_url(BASE+SIGNUP)
    page.locator("#signup-email").wait_for()
    page.go_back()
    page.wait_for_url(BASE+"/guides")
    if js:
        for path in sorted(PAGES - {"/pricing","/guides"}):
            page.goto(BASE+path+CAMPAIGN)
            fit()
            if path=="/for-salons":
                assert page.locator("#scene-salon").is_checked()
                page.locator("#examples").evaluate("e=>e.scrollIntoView()")
                capture("salon")
    assert not errors, errors
    context.close()
    print(f"{width}px JS={js} OK, anonymous group arrival, both examples, keyboard, refresh, Back, "
          "pricing and guide to signup, reduced motion, no overflow, no API, POST or third-party requests")


if __name__=="__main__":
    raw_checks()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--disable-background-networking"])
        try:
            for width, js in [(360,True),(1366,True),(360,False)]:
                browser_checks(browser,width,js)
        finally:
            browser.close()
