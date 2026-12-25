# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Verify the fonts Chromium actually uses for the code controls and source."""
from argparse import ArgumentParser
from pathlib import Path

from playwright.sync_api import sync_playwright


ARTICLE = "/MoeCTF2025-Crypto-wp/"
BLOCK = '.expressive-code[data-code-line-count="119"]'
CJK = "gongfanletaoti"
LATIN = "Candy Beans"
MONO = "JetBrains Mono"


def check_viewport(browser, base: str, width: int, screenshots: Path | None):
    page = browser.new_page(
        viewport={"width": width, "height": 880},
        is_mobile=width < 768,
        has_touch=width < 768,
        device_scale_factor=2,
        reduced_motion="reduce",
    )
    page.set_default_timeout(15000)
    page.route("**/*", lambda route: route.continue_()
               if route.request.url.startswith(base + "/") and route.request.method == "GET"
               else route.abort())
    cdp = page.context.new_cdp_session(page)
    cdp.send("DOM.enable")
    cdp.send("CSS.enable")

    def verify(selector: str, expected: set[str]):
        node = page.locator(selector).first
        node.wait_for(state="visible")
        node.evaluate("""async el => {
            el.scrollIntoView({block: 'center', behavior: 'instant'});
            await new Promise(requestAnimationFrame);
            await document.fonts.ready;
        }""")
        root = cdp.send("DOM.getDocument")["root"]
        node_id = cdp.send("DOM.querySelector", {
            "nodeId": root["nodeId"], "selector": selector,
        })["nodeId"]
        fonts = cdp.send("CSS.getPlatformFontsForNode", {"nodeId": node_id})["fonts"]
        used = {f["familyName"] for f in fonts if f["glyphCount"]}
        print(f"{width}px {selector}: {', '.join(sorted(used))}")
        if used != expected or not all(f["isCustomFont"] for f in fonts):
            raise AssertionError(f"Expected {sorted(expected)}, got {fonts}")

    try:
        page.goto(base + ARTICLE)
        button = page.locator(BLOCK + " .code-extra")
        button.wait_for(state="visible")
        if button.inner_text().strip() != "展开余下 109 行":
            raise AssertionError("The reference button changed. Check the article and preview line count.")
        # A trailing comma shares an inline flex box with the identifier.
        # Measure the text itself, since the box can hide a second line.
        names = page.locator(".markdown-content .prose-tail > code.prose-notation")
        assert names.evaluate_all("""async nodes => {
            await document.fonts.ready;
            const short = nodes.filter(el => /^[A-Za-z0-9_]{2,10}$/.test(el.textContent));
            return short.length > 0 && short.every(el => {
                const text = document.createRange();
                text.selectNodeContents(el);
                return text.getClientRects().length === 1;
            });
        }"""), f"{width}px: expected short identifiers before punctuation to stay on one line"
        verify(BLOCK + " .code-extra", {CJK, LATIN})
        if screenshots:
            screenshots.mkdir(exist_ok=True, parents=True)
            button.screenshot(path=screenshots / f"code-font-{width}.png", animations="disabled")
        verify(BLOCK + " .ec-line .code span", {MONO})
        block = page.locator(BLOCK)
        block.locator(".ec-line .gutter").first.click()
        verify(BLOCK + ' [data-code-action="selected"]', {CJK, LATIN})
        block.locator('[data-code-action="menu"]').click()
        verify('.code-menu [data-code-action="fullscreen"]', {CJK})
        page.locator('.code-menu [data-code-action="fullscreen"]').click()
        verify('.code-viewer header [data-code-action="wrap"]', {CJK})
        verify(".code-viewer .ec-line .code span", {MONO})
        page.keyboard.press("Escape")
        button.click()
        page.locator(BLOCK + ".expanded").wait_for()
        block.locator(".collapse-toggle-btn").click()
        button.wait_for(state="visible")
    finally:
        page.close()


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:4321")
    parser.add_argument("--executable", help="Optional Chromium executable path")
    parser.add_argument("--screenshots", type=Path, help="Save the button at both widths")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.executable)
        try:
            for width in (1440, 390):
                check_viewport(browser, args.base.rstrip("/"), width, args.screenshots)
        finally:
            browser.close()
    print("Code control fonts OK")


if __name__ == "__main__":
    main()
