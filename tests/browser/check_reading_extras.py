# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Check public reading positions, table tools and playlist favorites in a local preview."""

from argparse import ArgumentParser

from playwright.sync_api import sync_playwright

from check_scroll_performance import install_routes


ARTICLE = "/Cryptography-Knowledge-Overview/"
PROGRESS = """() => {
    const rect = document.querySelector('.markdown-content').getBoundingClientRect();
    return Math.round(100 * (88 - rect.top) / (rect.height - innerHeight + 88));
}"""


def check_resume(page, base):
    # All data is synthetic and confined to the isolated Playwright context.
    page.add_init_script("""
        if (!sessionStorage.getItem('seeded')) {
            for (const [path, savedAt] of [['/number-theory/', 1],
                ['/Cryptography-Knowledge-Overview/', 2], ['/MT19937/', 3], ['/removed/', 4]]) {
                localStorage.setItem('reading:' + path, JSON.stringify({
                    heading: 'no-longer-present', percent: 64, ratio: .4, savedAt
                }));
            }
            sessionStorage.setItem('seeded', '1');
        }
        Object.defineProperty(navigator, 'clipboard', {value: {writeText: async text => {
            const rows = text.split('\\n');
            window.copyShape = [rows.length, (rows[1].match(/---/g) || []).length];
        }}});
    """)
    page.goto(base + "/archive/", wait_until="networkidle")
    button = page.locator(".resume-toggle")
    button.click()
    items = page.locator("#archive-reading a")
    assert items.evaluate_all("links => links.map(el => el.pathname)") == [ARTICLE, "/number-theory/"]
    assert button.evaluate("b => b.parentElement.scrollWidth <= b.parentElement.clientWidth + 1")
    page.evaluate("window.stillHere = true")
    items.first.click()
    page.wait_for_url(base + ARTICLE)
    page.wait_for_selector("#post-container[data-blocks-measured]")
    page.wait_for_function("!document.documentElement.classList.contains('is-changing') && scrollY > 1000")
    assert page.evaluate("window.stillHere && !sessionStorage.getItem('blog:continue-once')")
    assert page.locator(".reading-resume").is_hidden()
    assert page.evaluate(PROGRESS) == 64
    # Reloading a long post must not clamp the previous deep scroll to its
    # provisional height while off-screen Markdown sections are being measured.
    page.reload(wait_until="networkidle")
    page.wait_for_selector("#post-container[data-blocks-measured]")
    assert abs(page.evaluate(PROGRESS) - 64) <= 1
    assert page.evaluate("!document.documentElement.hasAttribute('data-restore-article')")


def check_tables(page, base, mobile):
    page.wait_for_selector(".table-expand:not([hidden])", state="attached")
    frame = page.locator(".reader-table-frame").first
    frame.evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")
    page.evaluate("document.fonts.ready")
    rows, columns = frame.locator("table").evaluate("t => [t.rows.length, t.rows[0].cells.length]")
    button = frame.locator(".table-expand")
    position = frame.evaluate("""el => {
        const wrapper = el.querySelector('.table-wrapper');
        wrapper.scrollLeft = 110;
        return [scrollY, wrapper.scrollLeft];
    }""")
    button.click()
    dialog = page.locator("dialog.table-viewer")
    viewport = dialog.locator(".table-viewport")
    by_column = dialog.locator("[data-columns]")
    assert by_column.get_attribute("aria-pressed") == str(mobile).lower()
    if mobile:
        assert viewport.locator('th[scope="row"]').count() == columns
        assert viewport.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    dialog.locator("[data-copy]").click()
    dialog.locator("[data-copied]").wait_for()
    assert page.evaluate("window.copyShape") == [rows + 1, columns]
    by_column.click()
    assert viewport.locator("tr").count() == (rows if mobile else columns)
    dialog.locator("[data-wrap]").click()
    assert viewport.get_attribute("data-wrap-lines") is None
    page.keyboard.press("Escape")
    page.wait_for_selector("html:not([data-article-modal])")
    assert button.evaluate("el => document.activeElement === el")
    assert frame.evaluate("el => [scrollY, el.querySelector('.table-wrapper').scrollLeft]") == position
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    # An ordinary visit still offers the prompt instead of jumping silently.
    page.goto(base + "/number-theory/", wait_until="networkidle")
    page.locator(".reading-resume").wait_for()
    assert page.evaluate("scrollY < 100")
    assert not page.locator("[data-table-styles], .reader-table-frame").count()


def check_favorites(page, base):
    media = []
    page.on("request", lambda request: media.append(1) if request.resource_type == "media" else None)
    page.goto(base + "/", wait_until="networkidle")
    assert not page.locator("[data-reader-styles], [data-table-styles], [data-code-styles]").count()
    panel = page.locator(".fab-music-panel")
    tracks = panel.locator(".track-list-item")
    hearts = panel.locator(".track-favorite")
    favorites = panel.locator(".favorites-filter")
    search = panel.locator('input[type="search"]')

    def open_queue():
        page.locator(".music-fab").click()
        panel.locator(".list-btn").click()
        tracks.nth(3).wait_for()
        hearts.first.locator("svg").wait_for()

    open_queue()
    title = tracks.nth(1).locator(".item-title").inner_text()
    hearts.nth(1).click()
    hearts.nth(3).press("Space")
    assert tracks.first.get_attribute("aria-current") == "true"
    favorites.click()
    assert tracks.count() == 2
    search.fill(title)
    assert tracks.count() == 1
    search.fill("")
    hearts.nth(1).press("Space")
    assert tracks.count() == 1
    assert hearts.first.evaluate("el => el === document.activeElement")
    panel.locator('[aria-label="定位当前歌曲"]').click()
    assert tracks.count() > 2 and tracks.first.get_attribute("aria-current") == "true"
    # Unknown IDs, including tracks removed by the local availability filter,
    # should never add an entry or start a media request.
    page.evaluate("""() => {
        const key = Object.keys(localStorage).find(k => k.endsWith(':favorites'));
        const ids = JSON.parse(localStorage.getItem(key));
        if (ids.length !== 1 || !/^id\\/[0-9]+$/.test(ids[0])) throw Error('Unexpected favorite');
        localStorage.setItem(key, JSON.stringify([...ids, 'id/removed']));
    }""")
    page.reload(wait_until="networkidle")
    open_queue()
    favorites.click()
    assert tracks.count() == 1 and tracks.first.locator(".item-title").inner_text() == title
    # A second tab changes only the synthetic favorites in this test context.
    peer = page.context.new_page()
    install_routes(peer, base)
    peer.goto(base + "/robots.txt")
    peer.evaluate("""() => {
        window.favKey = Object.keys(localStorage).find(k => k.endsWith(':favorites'));
        window.saved = localStorage.getItem(favKey);
        localStorage.removeItem(favKey);
    }""")
    tracks.first.wait_for(state="detached")
    peer.evaluate("localStorage.setItem(favKey, saved)")
    tracks.first.wait_for()
    peer.close()
    hearts.first.click()
    assert tracks.count() == 0
    assert favorites.evaluate("el => document.activeElement === el")
    assert not media


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:4321")
    parser.add_argument("--executable")
    args = parser.parse_args()
    base = args.base.rstrip("/")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.executable)
        for width in (1366, 390, 320):
            mobile = width < 768
            context = browser.new_context(
                viewport={"width": width, "height": 852}, has_touch=mobile, is_mobile=mobile,
                service_workers="block", locale="zh-CN",
            )
            page = context.new_page()
            page.set_default_timeout(12000)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            install_routes(page, base)
            check_resume(page, base)
            check_tables(page, base, mobile)
            check_favorites(page, base)
            assert not errors, errors
            context.close()
            print(f"{width}px resume, reload, table and favorites checks passed.", flush=True)
        browser.close()


if __name__ == "__main__":
    main()
