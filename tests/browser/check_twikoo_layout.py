# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Check the real Twikoo widget across Swup transitions, without sending comments."""
from argparse import ArgumentParser
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


def verify(browser, base: str, width: int, screenshots: Path | None = None) -> None:
    page = browser.new_page(
        viewport={"width": width, "height": 900},
        has_touch=width < 768,
        is_mobile=width < 768,
        reduced_motion="reduce",
    )
    page.set_default_timeout(12000)
    loads = []

    def intercept(route):
        request = route.request
        url = urlsplit(request.url)
        if request.url.startswith(base + "/") and request.method == "GET":
            if url.path.endswith("/twikoo.all.min.js"):
                loads.append(request.url)
            route.continue_()
        elif request.resource_type in {"xhr", "fetch", "preflight"}:
            # Only local synthetic API responses. Never send an actual comment.
            route.fulfill(
                status=200,
                headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"},
                json={"data": [], "count": 0, "success": True},
            )
        else:
            route.abort()

    page.route("**/*", intercept)

    def navigate(path):
        page.evaluate("""url => new Promise(resolve => {
            document.addEventListener('swup:visit:end', () => resolve(true), { once: true });
            window.swup.navigate(url);
        })""", path)
        page.wait_for_url(base + path)
        page.wait_for_function("!document.documentElement.classList.contains('is-changing')")

    def measure(stage):
        page.locator("#twikoo-container").evaluate(
            "node => node.scrollIntoView({behavior:'instant', block:'center'})"
        )
        page.locator("#twikoo-container .tk-submit textarea").first.wait_for(state="attached")
        metrics = page.evaluate("""() => {
            const root = document.querySelector('#twikoo-container');
            const box = s => root.querySelector(s)?.getBoundingClientRect().width ?? -1;
            return {
                avatar: Math.round(box('.tk-submit .tk-avatar svg')),
                row: getComputedStyle(root.querySelector('.tk-meta-input')).display,
                editor: Math.round(box('.tk-submit textarea')),
                styles: [...document.querySelectorAll('style')].filter(
                    e => e.textContent.trim().startsWith('.tk-meta-input {')).length,
                forms: root.querySelectorAll('.tk-submit textarea').length
            };
        }""")
        print(f"{width}px {stage}: {metrics}")
        if not (20 <= metrics["avatar"] <= 64 and metrics["row"] == "flex"
                and metrics["editor"] > 160 and metrics["forms"] == 1 and metrics["styles"] == 1):
            raise AssertionError(f"Twikoo layout failed at {stage}: {metrics}")

    try:
        page.goto(base + "/MT19937/")
        page.wait_for_function("Boolean(window.swup?.navigate)")
        measure("direct")
        navigate("/")
        navigate("/MT19937/")
        measure("return")
        navigate("/two-squares/")
        measure("public article")
        navigate("/MT19937/")
        measure("second return")
        if len(loads) != 1:
            raise AssertionError(f"Expected one Twikoo script request, got {len(loads)}")
        if screenshots:
            screenshots.mkdir(exist_ok=True, parents=True)
            page.locator("#twikoo-container .tk-submit").first.screenshot(
                path=screenshots / f"twikoo-{width}.png", animations="disabled"
            )
    finally:
        page.close()


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:4321")
    parser.add_argument("--executable", help="Optional Chromium executable path")
    parser.add_argument("--screenshots", type=Path, help="Save a form screenshot at each width")
    args = parser.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=args.executable)
        try:
            for width in (1440, 390):
                verify(browser, args.base.rstrip("/"), width, args.screenshots)
        finally:
            browser.close()
    print("Twikoo layout OK")


if __name__ == "__main__":
    main()
