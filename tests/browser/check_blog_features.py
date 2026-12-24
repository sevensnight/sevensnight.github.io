# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Production regression checks for the reading pane, series, calendar and full player."""

import json
from argparse import ArgumentParser
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from check_scroll_performance import install_routes


def fits(page, selector):
    box = page.locator(selector).bounding_box()
    viewport = page.viewport_size
    assert box and min(box["width"], box["height"]) > 12, (selector, box)
    for pos, size in [("x", "width"), ("y", "height")]:
        assert box[pos] >= -1 and box[pos] + box[size] <= viewport[size] + 1, (selector, box, viewport)


def check_stage(page, base, width):
    # Never use real audio, lyrics or external art in a test.
    def stand_in(route):
        if route.request.resource_type in ("xhr", "preflight") and "twikoo" in route.request.url:
            return route.fulfill(headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"},
                json={"data": [], "count": 0, "success": True})
        if route.request.resource_type == "image":
            return route.fulfill(content_type="image/png", headers={"Access-Control-Allow-Origin": "*"},
                body=(Path(__file__).parents[2] / "public/favicon/avatar-64.png").read_bytes())
        if route.request.resource_type in ("xhr", "fetch") and "meting" in route.request.url:
            lines = "\n".join(f"[00:{i * 2:02d}.00]定位测试 {i}" for i in range(21))
            return route.fulfill(content_type="text/plain", body=lines, headers={"Access-Control-Allow-Origin": "*"})
        return route.fallback()

    page.route("https://**/*", stand_in)
    page.add_init_script("""{
        window.testAudio = [];
        window.Audio = new Proxy(window.Audio, {construct(target, args) {
            const audio = new target(...args);
            window.testAudio.push(audio);
            return audio;
        }});
    }""")
    page.goto(base + "/", wait_until="networkidle")
    assert not page.evaluate("""performance.getEntriesByType("resource").some(item =>
        /MusicStage|Lyrics\\.|reference-panel|reading-index|playlist\\.json|admin\\.js/.test(item.name))""")
    small = page.locator(".fab-music-panel")
    stage = page.locator(".music-stage")
    page.locator(".music-fab").click()
    small.locator(".list-btn").click()
    small.locator(".track-list-item").nth(1).click()
    page.wait_for_function("testAudio.length === 1 && testAudio[0].currentTime > 0.2")
    small.locator(".playlist-content").evaluate("node => node.scrollTop = 145")
    start = page.evaluate("testAudio[0].currentTime")
    small.locator(".stage-trigger").click()
    stage.locator(".lyric-lines").wait_for()
    assert page.evaluate("testAudio.length === 1 && !testAudio[0].paused && testAudio[0].currentTime") >= start
    assert stage.bounding_box()["width"] >= width - 22, "Stage style missing in production"
    assert stage.evaluate("node => !!node.style.getPropertyValue('--cover-tone')")
    for selector in [".music-stage .jacket", ".music-stage .controls-row", ".music-stage .words"]:
        fits(page, selector)
    stage.locator(".lyric-lines button").nth(6).click()
    page.wait_for_function("testAudio[0].currentTime >= 12")
    assert page.evaluate("testAudio[0].currentTime") < 16
    stage.locator(".lyric-lines").hover()
    page.mouse.wheel(0, 85)
    stage.get_by_role("button", name="回到当前歌词").click()
    page.wait_for_timeout(510)
    distance = stage.locator(".lyric-lines").evaluate("""panel => {
        const center = el => el.getBoundingClientRect().top + el.offsetHeight / 2;
        return Math.abs(center(panel) - center(panel.querySelector('[aria-current=true]')));
    }""")
    assert distance < 45, distance
    stage.locator(".list-btn").click()
    stage.locator(".track-favorite").nth(1).click()
    stage.locator(".favorites-filter").click()
    assert stage.locator(".track-list-item").count() == 1
    stage.locator("input[type=search]").fill("no-such-test-title-1927")
    assert not stage.locator(".track-list-item").count()
    stage.locator("input[type=search]").fill("")
    stage.get_by_role("button", name="关闭播放列表").click()
    stage.locator(".jacket").click()
    assert stage.locator(".transport").get_attribute("inert") is not None
    stage.locator(".jacket").click()
    if width == 390:
        page.set_viewport_size({"width": 844, "height": 390})
        page.wait_for_timeout(250)
        fits(page, ".music-stage .controls-row")
        fits(page, ".music-stage .jacket")
        page.set_viewport_size({"width": 390, "height": 844})
    page.keyboard.press("Escape")
    stage.wait_for(state="detached")
    assert page.evaluate("testAudio.length === 1 && !testAudio[0].paused")
    assert small.locator(".playlist-content").evaluate("node => node.scrollTop") > 110
    small.locator(".favorites-filter").click()
    assert small.locator(".track-list-item").count() == 1
    small.get_by_role("button", name="暂停", exact=True).click()
    small.locator(".lyrics-btn").click()
    small.locator(".lyric-lines").wait_for()
    assert small.locator(".lyric-lines").evaluate("node => getComputedStyle(node).overflowY === 'auto'")
    page.locator(".music-fab").click()
    print(width, "player continuity, artwork, lyrics, queue, controls and favorites passed")


def check_deep_queue(page, base):
    songs = json.loads((Path(__file__).parents[2] / "public/music/playlist.json").read_text(encoding="utf-8"))
    tracks = songs["tracks"]
    if len(tracks) < 100:
        return
    # Let the previous player save on pagehide before seeding the next session.
    page.goto(base + "/api/reading-index.json")
    key = "blog:music:meting:netease:playlist:" + songs["playlistId"]
    page.evaluate("([key, id]) => localStorage.setItem(key, JSON.stringify({track:'id/'+id, position:0}))",
                  [key, str(tracks[-5]["id"])])
    page.goto(base + "/", wait_until="networkidle")
    page.locator(".music-fab").click()
    page.locator(".stage-trigger").click()
    stage = page.locator(".music-stage")
    stage.locator(".list-btn").click()
    panel = stage.locator(".playlist-content")
    current = panel.locator(".queue-row:has(.is-current)")
    current.wait_for()
    assert current.get_attribute("aria-posinset") == str(len(tracks) - 4)
    assert panel.locator(".queue-row").count() <= 64
    for fraction in (0.5, 0, 1):
        panel.evaluate("(el, t) => el.scrollTop = t * (el.scrollHeight - el.clientHeight)", fraction)
        page.wait_for_function("""() => {
            const el = document.querySelector('.music-stage .playlist-content');
            const rows = el.querySelectorAll('.queue-row');
            const rect = el.getBoundingClientRect();
            return rows.length && rows.length <= 64 &&
                rows[0].getBoundingClientRect().top <= rect.top + 6 &&
                rows[rows.length - 1].getBoundingClientRect().bottom >= rect.bottom - 6;
        }""")
    stage.get_by_role("button", name="定位当前歌曲").click()
    current.wait_for()
    assert current.get_attribute("aria-posinset") == str(len(tracks) - 4)
    print("Deep playlist restore, bounded rows and scroll jumps passed")


def check_reading(page, base, width):
    requests = []
    page.on("request", lambda request: requests.append(urlsplit(request.url).path))
    page.goto(base + "/archive/", wait_until="networkidle")
    series = page.locator(".post-series").first
    pane = page.locator(".reference-pane")
    assert page.locator(".writing .day").count() > 1
    assert page.locator(".writing .cells").count() == 2
    day = page.locator(".writing .day button").first
    day.click()
    assert page.locator(".day-posts a").count() >= 2
    day.click()
    series.locator("summary").click()
    assert series.locator(".series-list a").count() >= 4
    first = series.locator(".series-list a").first
    if width > 700:
        first.hover()
        page.mouse.wheel(0, 500)
        page.wait_for_timeout(480)
        assert not pane.count() and "/api/reading-index.json" not in requests
        page.mouse.move(15, 110)
        first.hover()
        pane.wait_for()
        fits(page, ".reference-pane")
        pane.locator(".pin").click()
        pane.locator(".excerpt").wait_for()
        assert not pane.locator(".excerpt :is(img,script,a,button,iframe,[id])").count()
        before = pane.bounding_box()
        grip = pane.locator(".grip").bounding_box()
        page.mouse.move(grip["x"] + 8, grip["y"] + 8)
        page.mouse.down()
        page.mouse.move(grip["x"] + 68, grip["y"] + 14, steps=4)
        page.mouse.up()
        assert abs(pane.bounding_box()["x"] - before["x"]) > 10
        page.keyboard.press("Escape")
        pane.wait_for(state="detached")
    page.goto(base + "/archive/?category=wp", wait_until="networkidle")
    assert page.locator(".writing .day").count() == 4
    page.goto(base + "/MoeCTF2025-Crypto-wp/", wait_until="networkidle")
    assert series.locator('[aria-current="page"]').count() == 1
    if width > 700:
        page.locator("#floating-toc-btn button").click()
        page.locator(".floating-toc-item").first.hover()
        pane.locator(".excerpt").wait_for()
        pane.locator(".pin").click()
        page.locator(".floating-toc-panel.show").wait_for(state="detached")
        selected = pane.locator('[aria-label="对照章节"]').input_value()
        page.locator("#floating-toc-btn button").click()
        page.locator(".floating-toc-item").nth(3).click()
        assert pane.locator('[aria-label="对照章节"]').input_value() == selected
        page.locator("#floating-toc-btn button").click()
        page.keyboard.press("Escape")
        page.locator(".floating-toc-panel.show").wait_for(state="detached")
        assert pane.is_visible()
        page.keyboard.press("Escape")
        pane.wait_for(state="detached")
    page.locator("[data-compare]").click()
    pane.locator(".excerpt").wait_for()
    fits(page, ".reference-pane")
    chapter = pane.locator('[aria-label="对照章节"]')
    chapter.select_option(index=2)
    selected = chapter.input_value()
    page.locator("#floating-toc-btn button").click()
    page.locator(".floating-toc-item").nth(3).click()
    assert chapter.input_value() == selected
    page.locator(".floating-toc-panel.show").wait_for(state="detached")
    assert pane.locator(".excerpt").evaluate("node => node.innerText.trim().length") > 0
    assert not pane.locator(".excerpt :is(img,script,a,button,iframe,[id])").count()
    y = pane.bounding_box()["y"]
    page.mouse.move(5, 110)
    page.mouse.wheel(0, 500)
    page.wait_for_timeout(300)
    assert abs(pane.bounding_box()["y"] - y) < 2 and page.evaluate("scrollY") > 0
    pane.locator('[aria-label="对照文章"]').select_option(value="/number-theory/")
    pane.locator(".excerpt").wait_for()
    assert "/number-theory/" in pane.locator("footer a").get_attribute("href")
    assert not pane.locator("option[value='/MT19937/']").count()
    page.evaluate("window.swup.navigate('/MT19937/')")
    page.locator("#post-container[data-encrypted]").wait_for()
    assert not page.locator("[data-compare], .reference-pane, .post-series").count()
    page.wait_for_timeout(550)
    requests.clear()
    page.evaluate("window.swup.navigate('/archive/')")
    page.locator(".writing").wait_for()
    assert "/MT19937/" not in requests
    print(width, "archive, series, section preview, protected route and Swup passed")


def main():
    parser = ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:4321")
    parser.add_argument("--executable")
    args = parser.parse_args()
    base = args.base.rstrip("/")
    assert urlsplit(base).hostname in ("127.0.0.1", "localhost")
    with sync_playwright() as driver:
        browser = driver.chromium.launch(executable_path=args.executable)
        for width, height in [(1366, 860), (390, 844), (320, 640)]:
            page = browser.new_page(viewport={"width": width, "height": height}, locale="zh-CN",
                reduced_motion="reduce" if width == 320 else "no-preference")
            page.set_default_timeout(7000)
            install_routes(page, base)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            check_stage(page, base, width)
            if width == 1366:
                check_deep_queue(page, base)
            check_reading(page, base, width)
            assert not errors, errors
            page.context.close()
        browser.close()


if __name__ == "__main__":
    main()
