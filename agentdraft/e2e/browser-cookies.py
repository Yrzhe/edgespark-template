import json
import sys
from playwright.sync_api import sync_playwright

fixture = json.load(sys.stdin)
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome")
    context = browser.new_context()
    page = context.new_page()
    page.goto(fixture["project"]["unlock_url"])
    inherited = page.goto(fixture["inherited"]["url"])
    assert inherited is not None and inherited.status == 200
    inherited_cookies = context.cookies([fixture["inherited"]["url"]])
    assert any(cookie["name"].startswith("ap_") for cookie in inherited_cookies)
    assert not any(cookie["name"].startswith("ad_") for cookie in inherited_cookies)
    own = page.goto(fixture["own"]["unlock_url"])
    assert own is not None and own.status == 200
    own_cookie = next(cookie for cookie in context.cookies([fixture["own"]["url"]]) if cookie["name"].startswith("ad_"))
    assert own_cookie["path"].endswith("/d/" + fixture["own"]["slug"] + "/")
    assert not any(cookie["name"] == own_cookie["name"] for cookie in context.cookies([fixture["inherited"]["url"]]))
    print("Project cookie alone opened the inherited draft. The own-password draft cookie stays on its own path.")
