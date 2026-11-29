"""Run a headless Chrome verification from an ephemeral fixture over stdin."""
import json
import re
import sys
import traceback
import time
from playwright.sync_api import sync_playwright

def report_error(kind, error, stack):
    message = "".join(traceback.format_exception(kind, error, stack))
    message = re.sub(r"([?&]k=)[A-Za-z0-9_-]+", r"\1[redacted]", message)
    message = re.sub(r"(/~c/)[^/\s]+", r"\1[redacted]", message)
    sys.stderr.write(message)


sys.excepthook = report_error


def wait(page, expression):
    end = time.monotonic() + 20
    while time.monotonic() < end:
        if page.evaluate(expression):
            return
        time.sleep(0.1)
    raise AssertionError("Browser condition failed: " + expression)


fixture = json.load(sys.stdin)
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome")
    context = browser.new_context(ignore_https_errors=True)
    for item in fixture["cookie"].split("; "):
        name, value = item.split("=", 1)
        context.add_cookies([{"name": name, "value": value, "url": fixture["base"], "httpOnly": True}])
    page = context.new_page()
    page.goto(fixture["base"] + "/app", wait_until="domcontentloaded")
    assert page.evaluate("fetch('/api/me').then(response => response.status)") == 200
    response = page.goto(fixture["url"], wait_until="commit")
    if fixture.get("password"):
        assert response is not None and response.status == 401
        page.locator("#password").fill(fixture["password"])
        page.get_by_role("button", name="Show password").click()
        assert page.locator("#password").get_attribute("type") == "text"
        page.get_by_role("button", name="Hide password").click()
        page.get_by_role("button", name="Open draft").click()
        page.wait_for_url("**/~c/*/")
        assert "/~c/" in page.url and "?k=" not in page.url
        fresh = browser.new_context(ignore_https_errors=True).new_page()
        response = fresh.goto(fixture["unlockUrl"], wait_until="domcontentloaded")
        assert response is not None and response.status == 200 and "/~c/" in fresh.url
        assert "?k=" not in fresh.url
        isolated = browser.new_context(ignore_https_errors=True).new_page()
        gated = isolated.goto(page.url, wait_until="domcontentloaded")
        assert gated is not None and gated.status == 401
        assert isolated.locator("#password").is_visible()
        print("Password form and one-click unlock work. A pasted capability asks a fresh Chrome profile for the password.")
    else:
        assert response is not None and response.status == 200
    wait(page, "document.body?.dataset.isolated === 'true'")
    assert page.evaluate("self.origin") == "null"
    print("Signed-in dashboard can read owner identity. The sandboxed draft can read neither owner token nor management data.")
    if fixture.get("checkLibraries", True):
        try:
            wait(page, "Boolean(window.Chart) && document.querySelector('strong')?.getBoundingClientRect().width === 112")
            wait(page, """[...document.styleSheets].some(sheet =>
                sheet.href?.startsWith('https://fonts.googleapis.com/')) && document.fonts.check('16px Albert Sans')""")
        except AssertionError:
            print("CDN probe:", page.evaluate("""({
                chart: Boolean(window.Chart),
                width: document.querySelector('strong')?.getBoundingClientRect().width,
                font: [...document.fonts].map(face => ({family: face.family, status: face.status})),
            })"""))
            raise
        print("Chart.js, Google Fonts, and Tailwind run inside the draft.")
    wait(page, "document.body?.dataset.moduleWorked === 'loaded'")
    print("An ESM entry imported a relative module and fetched draft JSON.")
    if fixture.get("checkData"):
        try:
            wait(page, "document.body?.dataset.dataWorks === 'true' || !!document.body?.dataset.dataError")
            assert page.evaluate("document.body?.dataset.dataWorks") == "true", page.evaluate("document.body?.dataset.dataError")
        except AssertionError:
            print("Viewer client detail:", page.evaluate("document.body?.dataset.dataError"))
            raise
        print("The same isolated draft added and listed a record through agentdraft.js.")
    wait(page, "document.querySelector('img')?.naturalWidth > 0")
    try:
        wait(page, "document.querySelector('video')?.readyState >= 1")
    except AssertionError:
        print(page.evaluate("document.querySelector('video').error?.message"))
        raise
    result = page.evaluate("""async () => {
      const video = document.querySelector('video');
      video.muted = true;
      await video.play();
      video.pause();
      const seeked = new Promise(resolve => video.addEventListener('seeked', resolve, { once: true }));
      video.currentTime = 2;
      await seeked;
      return video.currentTime;
    }""")
    assert 1.9 <= result <= 2.2
    page.locator("a").click()
    assert page.locator("body").inner_text() == "Nested"
    print("A relative image loaded, the video played and sought to 2 s, and a relative nested folder opened.")
