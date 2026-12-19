# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Regression checks for navigation, themes, article scrolling and the music queue."""

from argparse import ArgumentParser
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit
import json
import re
import wave

from playwright.sync_api import sync_playwright


def silent_track() -> bytes:
    """Supply enough seekable, silent audio for several real timeupdate events."""
    stream = BytesIO()
    with wave.open(stream, "wb") as file:
        file.setparams((1, 1, 8000, 0, "NONE", "not compressed"))
        file.writeframes(bytes([128]) * (8000 * 45))
    return stream.getvalue()


def install_routes(page, base):
    audio = silent_track()
    origin = urlsplit(base).netloc

    def handle(route):
        request = route.request
        if request.resource_type == "media":
            match = re.fullmatch(r"bytes=(\d+)-(\d*)", request.headers.get("range", ""))
            start = int(match[1]) if match else 0
            end = min(len(audio) - 1, int(match[2])) if match and match[2] else len(audio) - 1
            if start > end:
                return route.fulfill(status=416)
            headers = {"Accept-Ranges": "bytes"}
            if match:
                headers["Content-Range"] = f"bytes {start}-{end}/{len(audio)}"
            return route.fulfill(
                status=206 if match else 200, headers=headers,
                content_type="audio/wav", body=audio[start:end + 1],
            )
        if urlsplit(request.url).netloc == origin and request.method in ("GET", "HEAD"):
            return route.continue_()
        return route.abort()

    page.route("**/*", handle)


def metrics(session):
    items = session.send("Performance.getMetrics")["metrics"]
    return {item["name"]: item["value"] for item in items}


def measure(page, session, label, start, end, duration=1800):
    """Use the same distance and duration at any refresh rate. Timings are descriptive."""
    page.evaluate("y => scrollTo({top:y, behavior:'instant'})", start)
    page.wait_for_timeout(180)
    before = metrics(session)
    frames = page.evaluate("""([start, end, duration]) => new Promise(resolve => {
        const samples = [];
        let begin, previous;
        function step(now) {
            if (begin === undefined) begin = now;
            else samples.push(now - previous);
            previous = now;
            const fraction = Math.min(1, (now - begin) / duration);
            if (start !== end) scrollTo({top:start + fraction * (end - start), behavior:'instant'});
            if (fraction < 1) requestAnimationFrame(step);
            else resolve(samples);
        }
        requestAnimationFrame(step);
    })""", [start, end, duration])
    after = metrics(session)
    result = {
        "fps": round(len(frames) * 1000 / sum(frames), 1),
        "p95_ms": round(sorted(frames)[int(len(frames) * 0.95)], 1),
        "max_ms": round(max(frames), 1),
        "over_50_ms": sum(x > 50 for x in frames),
        "style_ms": round(1000 * (after["RecalcStyleDuration"] - before["RecalcStyleDuration"])),
        "layouts": int(after["LayoutCount"] - before["LayoutCount"]),
    }
    print(label, json.dumps(result))
    return result


def swipe_queue(page, session, queue):
    """Send actual touch gestures to the scroller, independent of mouse-wheel support."""
    rect = queue.bounding_box()
    x, bottom = rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] - 8
    previous = queue.evaluate("el => el.scrollTop")
    background = page.evaluate("window.scrollY")
    for _ in range(2):
        for step in range(13):
            session.send("Input.dispatchTouchEvent", {
                "type": "touchMove" if step else "touchStart",
                "touchPoints": [{"x": x, "y": bottom - step * 12, "id": 0}],
            })
            page.wait_for_timeout(17)
        session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(800)
        top = queue.evaluate("el => el.scrollTop")
        assert top > previous + 80, f"Swipe failed or jumped from {previous} to {top}"
        assert page.evaluate("window.scrollY") == background, "Touch scrolled the background"
        previous = top


def check_queue(page, session, width, screenshots):
    panel = page.locator(".fab-music-panel")
    page.locator(".music-fab").click()
    link = panel.locator("a.song-link")
    link.locator('svg[aria-hidden="true"]').wait_for()
    assert "↗" not in link.inner_text()
    assert (link.get_attribute("href") or "").startswith("https://music.163.com/song?id=")
    assert link.get_attribute("target") == "_blank" and link.get_attribute("aria-label")
    link.hover()
    page.wait_for_timeout(350)
    assert link.evaluate("""link => {
        const icon = link.querySelector('svg');
        const box = icon.getBoundingClientRect();
        return box.width > 10 && box.left > link.querySelector('span').getBoundingClientRect().right &&
            box.right <= link.getBoundingClientRect().right + 1 &&
            getComputedStyle(link).color === getComputedStyle(icon).color;
    }"""), "Misaligned song link or hover color"
    panel.locator(".list-btn").click()
    queue = panel.locator(".playlist-content")
    rows = queue.locator(".track-list-item")
    rows.nth(1).wait_for()
    page.wait_for_timeout(420)
    rows.nth(1).click()
    panel.locator('[aria-label="暂停"]').wait_for()
    page.wait_for_timeout(600)
    assert rows.nth(1).get_attribute("aria-selected") == "true"
    if screenshots:
        panel.screenshot(path=screenshots / f"music-queue-{width}.png")
    queue.hover()
    page.mouse.wheel(0, 565)
    page.wait_for_timeout(250)
    top = queue.evaluate("el => el.scrollTop")
    assert top > 350, f"Wheel ignored or queue snapped to {top}"
    # Repaint the homepage while the player is active and the queue is scrolled.
    themes = [check_theme(page, width), check_theme(page, width)]
    assert queue.is_visible() and rows.nth(1).get_attribute("aria-selected") == "true"
    assert panel.locator('[aria-label="暂停"]').is_visible(), "Theme switch paused the song"
    start_time = panel.locator(".time-label").inner_text()
    page.wait_for_timeout(1100)
    assert start_time != panel.locator(".time-label").inner_text(), "Playback did not advance"
    assert abs(queue.evaluate("el => el.scrollTop") - top) <= 1, "Theme or progress reset the queue"
    panel.locator('[aria-label="下一首"]').click()
    page.wait_for_timeout(400)
    assert abs(queue.evaluate("el => el.scrollTop") - top) <= 1, "Track change moved the queue"
    if width < 768:
        swipe_queue(page, session, queue)
    size = rows.count()
    queue.evaluate("el => el.scrollTop = el.scrollHeight")
    page.wait_for_function("n => document.querySelectorAll('.track-list-item').length > n", arg=size)
    page.wait_for_timeout(520)
    assert rows.count() > size and queue.evaluate("el => el.scrollTop") > top
    panel.locator('[aria-label="定位当前歌曲"]').click()
    page.wait_for_timeout(350)
    assert queue.evaluate("""el => {
        const row = el.querySelector('.is-current').getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return row.top >= box.top-1 && row.bottom <= box.bottom+1;
    }""")
    query = panel.locator('input[type="search"]')
    title = rows.nth(0).locator(".item-title").inner_text()
    query.fill(title)
    page.wait_for_timeout(550)
    assert query.input_value() == title and rows.count() >= 1
    panel.locator('[aria-label="暂停"]').click()
    page.locator(".music-fab").click()
    print(f"{width}px queue held at {top}px during playback, paging and locate OK")
    return themes


def check_article_queue(page, width):
    page.wait_for_selector("#post-container[data-blocks-measured]")
    page.evaluate("""() => {
        const post = document.getElementById('post-container');
        window.blockChanges = 0;
        window.blockObserver = new MutationObserver(records => window.blockChanges += records.length);
        window.blockObserver.observe(post, { attributeFilter: ['data-blocks-measured'] });
    }""")
    page.locator(".music-fab").click()
    page.locator(".fab-music-panel .list-btn").click()
    page.locator(".fab-music-panel .track-list-item").nth(1).wait_for()
    # A warm browser may already have the CJK subsets for these titles.
    page.evaluate("""async () => {
        await document.fonts.ready;
        document.fonts.dispatchEvent(new FontFaceSetLoadEvent('loadingdone'));
    }""")
    page.wait_for_timeout(380)
    page.locator(".music-fab").click()
    changes = page.evaluate("() => { window.blockObserver.disconnect(); return window.blockChanges; }")
    assert changes == 0, "Opening the queue invalidated measured article blocks"
    print(f"{width}px new song glyphs left measured article blocks intact")


def check_theme(page, width, reduced=False):
    """Measure until the visible fade ends, not just until the theme flag clears."""
    page.emulate_media(reduced_motion="reduce" if reduced else "no-preference")
    result = page.evaluate("""() => new Promise((resolve, reject) => {
        const root = document.documentElement;
        const dark = !root.classList.contains('dark');
        const h = root.scrollHeight, y = scrollY;
        let delta = 0, maxGap = 0, frames = 0, transitions = 0;
        let changed = null, effect = null, fadeEnded = false;
        const button = document.getElementById('scheme-switch');
        const post = !!document.getElementById('post-container');
        const onFadeEnd = event => {
            if (event.target === document.body && event.pseudoElement === '::after' &&
                event.propertyName === 'opacity') fadeEnded = true;
        };
        document.body.addEventListener('transitionend', onFadeEnd);
        const start = performance.now();
        let prev = start;
        function sample() {
            const now = performance.now();
            maxGap = Math.max(maxGap, now - prev);
            prev = now;
            delta = Math.max(delta, Math.abs(scrollY - y), Math.abs(root.scrollHeight - h));
            effect ||= root.dataset.themeSwitch;
            if (root.classList.contains('dark') === dark && changed === null) {
                changed = Math.round(now - start);
                transitions = document.getAnimations().filter(a => a.transitionProperty === 'color').length;
            }
            if (now - start > 12000) {
                document.body.removeEventListener('transitionend', onFadeEnd);
                return reject(new Error('Theme did not settle: ' + effect));
            }
            if (changed === null || window.themeOptimizer.isOptimizing ||
                (effect === 'fade' && !fadeEnded) || frames++ < 2) {
                return requestAnimationFrame(sample);
            }
            document.body.removeEventListener('transitionend', onFadeEnd);
            resolve({changed_ms: changed, total_ms: Math.round(now - start),
                max_gap_ms: Math.round(maxGap), max_shift_px: delta, color_transitions: transitions,
                post, effect, snapshot: effect === 'snapshot', code_theme: root.dataset.theme,
                stored: localStorage.getItem('theme'), button: button.dataset.mode, dark,
                clean: !root.hasAttribute('data-theme-switch'),
                supports_snapshot: typeof document.startViewTransition === 'function'});
        }
        button.click();
        effect = root.dataset.themeSwitch;
        requestAnimationFrame(sample);
    })""")
    print(f"{width}px theme reduced={reduced}", json.dumps(result))
    assert result["code_theme"] == ("github-dark" if result["dark"] else "github-light")
    assert result["stored"] == result["button"] == ("dark" if result["dark"] else "light")
    assert result["clean"], "Temporary theme styles did not clear"
    assert result["max_shift_px"] <= 1, "Theme switch moved the article or collapsed its code"
    # Allow individual hover effects, but catch whole groups like the 32 song titles.
    assert result["color_transitions"] < 10, "Repeated color transitions during theme switch"
    expected = "fade" if result["post"] else "snapshot"
    if reduced or not result["supports_snapshot"]:
        expected = "instant"
    assert result["effect"] == expected, f"Unexpected theme effect: {result}"
    return result


def check_navigation(page, path, width):
    """Exercise the live Swup hooks and verify that the surrounding layout is stable."""
    result = page.evaluate("""path => new Promise((resolve, reject) => {
        const root = document.documentElement;
        const size = getComputedStyle(root).fontSize;
        const incoming = new WeakSet();
        const onTransition = event => {
            if (event.propertyName === 'opacity') incoming.add(event.target);
        };
        document.addEventListener('transitionrun', onTransition);
        const start = performance.now();
        let prev = start, maxGap = 0, finished = false;
        const limit = setTimeout(() => reject(new Error('Swup visit timed out')), 15000);
        document.addEventListener('swup:visit:end', () => { finished = true; }, {once:true});
        function sample() {
            const now = performance.now();
            maxGap = Math.max(maxGap, now - prev);
            prev = now;
            if (!finished) return requestAnimationFrame(sample);
            const container = document.getElementById('swup-container');
            const main = getComputedStyle(container);
            // Swup can finish a frame before Chromium commits the last opacity sample.
            if (container.getAnimations().some(a => a.transitionProperty === 'opacity')) {
                return requestAnimationFrame(sample);
            }
            clearTimeout(limit);
            document.removeEventListener('transitionrun', onTransition);
            resolve({total_ms: Math.round(now - start), max_gap_ms: Math.round(maxGap),
                path: location.pathname, visible: main.opacity === '1', scroll_y: scrollY,
                faded_in: incoming.has(container),
                stable_scale: size === getComputedStyle(root).fontSize,
                root_delay: root.style.getPropertyValue('--content-delay')});
        }
        requestAnimationFrame(sample);
        window.swup.navigate(path);
    })""", path)
    print(f"{width}px navigate", json.dumps(result))
    assert result["path"] == path and result["visible"], "Invisible or incomplete navigation"
    assert result["faded_in"], "The incoming page skipped its opacity transition"
    assert result["scroll_y"] == 0, "New content is still scrolling after navigation"
    assert result["stable_scale"] and not result["root_delay"], "Page switch restyled the root"
    return result


def verify(browser, width, base, screenshots):
    mobile = width < 768
    page = browser.new_page(
        viewport={"width": width, "height": 844 if mobile else 900},
        device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile,
        reduced_motion="no-preference",
    )
    page.set_default_timeout(10000)
    exceptions = []
    page.on("pageerror", lambda exc: exceptions.append(str(exc)))
    install_routes(page, base)
    session = page.context.new_cdp_session(page)
    session.send("Performance.enable")
    results = {}
    for label, path in (("home", "/"), ("article", "/number-theory/")):
        page.goto(base + path, wait_until="domcontentloaded")
        page.wait_for_function("() => !!window.swup")
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(1200)
        page.evaluate("""() => {
            window.textChanges = 0;
            const observer = new MutationObserver(list => window.textChanges += list.length);
            document.querySelectorAll("mizuki-typewriter > span").forEach(el => {
                observer.observe(el, { childList: true });
            });
        }""")
        results[label] = {
            "idle": measure(page, session, f"{label}-{width}-idle", 0, 0, 1200),
            "scroll": measure(page, session, f"{label}-{width}-down", 0, 1780, 2100),
            "return": measure(page, session, f"{label}-{width}-up", 1780, 0),
        }
        page.wait_for_timeout(480)
        assert page.evaluate("window.textChanges === 0"), "Typewriter replaced its text node"
        assert page.evaluate("""() => {
            const root = document.documentElement;
            const player = document.getElementById('music-player-root');
            return !root.style.getPropertyValue('--fab-visible-count') &&
                Number(player.style.getPropertyValue('--fab-visible-count')) > 0 &&
                root.scrollWidth <= root.clientWidth + 1;
        }"""), "Unscoped control styles or horizontal overflow"
        if label == "home":
            results["home_theme"] = check_queue(page, session, width, screenshots)
        else:
            check_article_queue(page, width)
    page.evaluate("scrollTo({top: 2250, behavior: 'instant'})")
    page.wait_for_timeout(460)
    results["theme"] = [check_theme(page, width), check_theme(page, width, reduced=True)]
    page.emulate_media(reduced_motion="no-preference")
    results["navigation"] = [check_navigation(page, path, width)
                             for path in ("/", "/archive/", "/number-theory/")]
    # Jump immediately, before every chapter has necessarily reached layout.
    page.wait_for_function("() => document.documentElement.hasAttribute('data-reader')")
    heading = page.evaluate("""() => {
        const headings = document.querySelectorAll('#post-container .custom-md :is(h2,h3)[id]');
        const target = headings[headings.length - 4];
        target.querySelector('a[href*="#"]').click();
        return target.id;
    }""")
    page.wait_for_selector("#post-container[data-sections-ready][data-blocks-measured]")
    page.wait_for_function("() => !document.querySelector('.markdown-section[data-rendered]')")
    page.wait_for_function("id => decodeURIComponent(location.hash.slice(1)) === id", arg=heading)
    page.wait_for_timeout(1600)
    offset = page.evaluate("id => document.getElementById(id).getBoundingClientRect().top", heading)
    assert 55 <= offset < 150, f"Article layout shifted the heading to {offset}px"
    results["anchor_top_px"] = round(offset)
    assert page.evaluate("""() => document.documentElement.scrollHeight > 30000 &&
        !document.documentElement.matches('.is-changing, .is-animating, .is-leaving') &&
        document.querySelector('#page-height-extend').classList.contains('hidden')""")
    # Compare the cached document geometry with a full layout. Keep this
    # separate from the timed portion because the read forces layout.
    heights = page.evaluate("""async () => {
        const root = document.documentElement;
        const post = document.getElementById('post-container');
        const settle = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const measure = async () => {
            const heights = [root.scrollHeight];
            post.removeAttribute('data-blocks-measured');
            await settle();
            heights.push(root.scrollHeight);
            post.dataset.blocksMeasured = '';
            await settle();
            heights.push(root.scrollHeight);
            return heights;
        };
        const initial = await measure();
        scrollTo({top: 0, behavior: 'instant'});
        window.codeBlockCollapser.expandAll();
        await settle();
        const expanded = await measure();
        window.codeBlockCollapser.collapseAll();
        await settle();
        return {initial, expanded, collapsed: await measure()};
    }""")
    for state, values in heights.items():
        assert max(values) - min(values) <= 1, f"Cached {state} blocks changed article height {values}"
    assert heights["expanded"][0] > heights["collapsed"][0], "Code controls did not toggle"
    results["article_heights_px"] = heights["initial"]
    results["expanded_heights_px"] = heights["expanded"]
    results["collapsed_heights_px"] = heights["collapsed"]
    assert not exceptions, exceptions
    page.close()
    return results


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:4321")
    parser.add_argument("--executable", help="Optional Chromium executable")
    parser.add_argument("--screenshots", type=Path)
    parser.add_argument("--report", type=Path, help="Write diagnostic timings as JSON")
    args = parser.parse_args()
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.executable)
        try:
            results = {width: verify(browser, width, args.base.rstrip("/"), args.screenshots)
                       for width in (1440, 390)}
        finally:
            browser.close()
    if args.report:
        args.report.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    print("Navigation, theme, scroll, queue and link checks OK")


if __name__ == "__main__":
    main()
