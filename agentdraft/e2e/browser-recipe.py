import base64
import json
import re
import sys

from playwright.sync_api import expect, sync_playwright

fixture = json.load(sys.stdin)
try:
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome")
        context = browser.new_context(ignore_https_errors=True)
        context.route("https://asset.agentdraft.invalid/tile.png", lambda route: route.fulfill(
            status=200, content_type="image/png", body=base64.b64decode(fixture["external_image"])))
        page = context.new_page()
        response = page.goto(fixture["url"], wait_until="commit")
        assert response is not None and response.status == 200
        expect(page.locator("#chart img")).to_have_js_property("complete", True)
        assert page.locator("#chart img").evaluate("image => image.naturalWidth") > 0
        page.get_by_role("button", name="Send comment").click(timeout=20000)
        expect(page.locator("#receipt")).to_be_visible(timeout=15000)
        assert page.locator("#receipt").inner_text() in ["Attached", "Metadata only"]
        print(page.locator("#receipt").inner_text())
except Exception as error:
    message = re.sub(r"([?&]k=)[A-Za-z0-9_-]+", r"\1[redacted]", str(error))
    message = re.sub(r"(/~c/)[^/\s]+", r"\1[redacted]", message)
    print(message, file=sys.stderr)
    sys.exit(1)
