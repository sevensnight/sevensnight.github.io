# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Check cold loads, responsive banners and code toolbar positions on a built blog."""

from argparse import ArgumentParser
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

from check_scroll_performance import install_routes


# The initial load is sampled before any scrolling or pointer input.
OBSERVE = """() => {
    const m = window.__loadMetrics = {lcp: 0, long: 0, cls: 0};
    let start = 0, last = 0, sum = 0;
    for (const type of ['largest-contentful-paint', 'layout-shift', 'longtask']) {
        new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
                if (type === 'largest-contentful-paint') m.lcp = Math.round(entry.startTime);
                if (type === 'longtask') m.long = Math.max(m.long, Math.round(entry.duration));
                if (type !== 'layout-shift' || entry.hadRecentInput) continue;
                const t = entry.startTime;
                if (!last || t - last >= 1000 || t - start >= 5000) {
                    start = t;
                    sum = 0;
                }
                last = t;
                sum += entry.value;
                m.cls = Math.max(m.cls, sum);
            }
        }).observe({type, buffered: true});
    }
}"""

LOAD = """() => {
    const resources = performance.getEntriesByType('resource')
        .filter(r => r.name.startsWith(location.origin + '/'));
    const initial = [...document.querySelectorAll('#banner-carousel picture source')]
        .filter(s => s.media && s.srcset);
    const candidates = new Set(initial.flatMap(s => s.srcset.split(',').map(c =>
        new URL(c.trim().split(' ')[0], location.href).href)));
    const hints = [...document.querySelectorAll('head link[rel=preload][as=image]')]
        .filter(l => matchMedia(l.media || 'all').matches);
    const requested = resources.filter(r => candidates.has(r.name));
    const current = [...document.querySelectorAll('#banner-carousel picture img')]
        .filter(img => candidates.has(img.currentSrc) && img.naturalWidth > 1);
    const math = document.querySelector('link[rel=stylesheet][data-katex]');
    const code = document.querySelector('link[rel=stylesheet][data-code-styles]');
    const activeHints = [...document.querySelectorAll('head link[rel=preload]')]
        .filter(l => matchMedia(l.media || 'all').matches);
    const fonts = activeHints.filter(l => l.hasAttribute('data-math-font'));
    const timesLoaded = link => resources.filter(r => r.name === link?.href).length;
    return {
        ...window.__loadMetrics,
        fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0),
        js: resources.filter(r => new URL(r.name).pathname.endsWith('.js')).length,
        banner_hints: hints.length, banner_loads: requested.length,
        matched: requested.every(r => current.some(i => i.currentSrc === r.name)),
        formula_hints: activeHints.filter(l => l.href === math?.href).length,
        formula_loads: timesLoaded(math),
        math_font_hints: fonts.length,
        math_fonts_reused: fonts.every(l => l.fetchPriority === 'low' && timesLoaded(l) === 1),
        code_hints: activeHints.filter(l => l.href === code?.href).length,
        code_loads: timesLoaded(code),
    };
}"""


def toolbar(page, width, screenshots):
    # Keep a handle to this exact block. A locator matching .collapsed would
    # silently start measuring the next block as soon as this one expands.
    block = page.locator(".markdown-section > .expressive-code.collapsed").first.element_handle()
    arrow = block.query_selector(".collapse-toggle-btn")
    readings = []
    offsets = None

    def sample(y, expanded):
        nonlocal offsets
        block.evaluate("""(el, y) => {
            const f = el.querySelector('.frame').getBoundingClientRect();
            if (y === 'end') y = 55 - f.height;
            if (y === 'gone') y = -40 - f.height;
            scrollTo({top: scrollY + f.top - y, behavior:'instant'});
        }""", y)
        # Wait across a paint so the compositor has applied sticky constraints.
        page.evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))")
        a = block.evaluate("""el => {
            const box = sel => el.querySelector(sel).getBoundingClientRect();
            const f = box('.frame'), b = box('.collapse-toggle-btn'), c = box('.copy-btn');
            return {top:f.top, bottom:f.bottom, button:b.top, end:b.bottom,
                inset:b.top-f.top, right:f.right-b.right, copy:c.top,
                toolbarCount:el.querySelectorAll('.code-tools').length};
        }""")
        assert arrow.get_attribute("aria-expanded") == str(expanded).lower()
        assert a["toolbarCount"] == 1 and abs(a["button"] - a["copy"]) < 1, a
        assert a["button"] >= a["top"] - 1 and a["end"] <= a["bottom"] + 1, a
        if offsets is None:
            offsets = a["inset"], a["right"]
        assert 0 <= a["right"] <= 75 and abs(offsets[1] - a["right"]) < 1, a
        if not expanded or a["top"] > 40:
            assert abs(offsets[0] - a["inset"]) < 1 and 0 <= a["inset"] <= 20, a
        if expanded and y == -80:
            assert 0 <= a["button"] <= 32, a
        readings.append({"expanded": expanded, "position": y,
                         **{k: round(v, 1) for k, v in a.items()}})
        if screenshots and y == 120:
            frame = block.query_selector(".frame").bounding_box()
            name = "open" if expanded else "closed"
            clip = {"x": frame["x"] + frame["width"] - 158, "y": frame["y"] - 8,
                    "width": 174, "height": 295}
            page.screenshot(path=screenshots / f"toolbar-{width}-{name}.png", clip=clip)

    for expanded in (False, True):
        for y in (330, 120, 0, -80, "end", "gone", 280):
            sample(y, expanded)
        arrow.click()
        page.wait_for_timeout(300)
    sample(120, False)
    # Exercise the second expansion control, then click while sticky. The
    # toolbar can be inside the frame but still covered by the site navbar.
    block.query_selector(".code-extra").click()
    page.wait_for_timeout(300)
    block.evaluate("""el => {
        const top = el.querySelector('.frame').getBoundingClientRect().top;
        scrollTo({top: scrollY + top + 145, behavior:'instant'});
    }""")
    page.wait_for_timeout(420)
    assert arrow.get_attribute("aria-expanded") == "true"
    assert arrow.evaluate("""el => {
        const b = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(b.x + b.width/2, b.y + b.height/2));
    }""")
    arrow.click()
    page.wait_for_timeout(300)
    assert arrow.get_attribute("aria-expanded") == "false"
    assert 0 <= block.query_selector(".frame").bounding_box()["y"] < 200
    return readings


def check_repeated_visits(page, session):
    """Compare listener counts at the same location after warm-up and revisits."""
    def counts():
        tracked = {"click": 0, "keydown": 0, "resize": 0, "wallpaper-mode-change": 0}
        for obj in ("document", "window"):
            ref = session.send("Runtime.evaluate", {"expression": obj})["result"]["objectId"]
            listeners = session.send("DOMDebugger.getEventListeners", {"objectId": ref})
            session.send("Runtime.releaseObject", {"objectId": ref})
            for entry in listeners["listeners"]:
                if entry["type"] in tracked:
                    tracked[entry["type"]] += 1
        return tracked

    def visit(path):
        status = page.evaluate("""path => new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('Timed out during ' + path)), 15000);
            let ready = false, progress = false;
            document.addEventListener('swup:animation:out:start', () => {
                ready = !!window.swup.visit.to.document;
                progress = !!document.getElementById('page-progress-bar')?.getAnimations().length;
            }, {once: true});
            document.addEventListener('swup:visit:end', () => {
                clearTimeout(timer);
                resolve({ready, progress, path:location.pathname,
                    pending:document.head.querySelectorAll('[data-visit-style]').length});
            }, {once: true});
            window.swup.navigate(path);
        })""", path)
        assert status == {"ready": True, "progress": True, "path": path, "pending": 0}, status
        if path == "/number-theory/":
            page.wait_for_selector("#post-container[data-blocks-measured]")
            assert page.locator(".collapse-toggle-btn").count() > 0
        if path == "/":
            page.wait_for_selector("#post-list-container.js-initialized", state="attached")
            page.wait_for_selector("#category-bar [data-active]", state="attached")
            page.wait_for_function("getComputedStyle(document.getElementById('page-progress-bar')).opacity === '0'")

    before = counts()
    for path in ("/archive/", "/", "/number-theory/", "/"):
        visit(path)
    warm = counts()
    for _ in range(2):
        visit("/archive/")
        visit("/")
    after = counts()
    # The first article imports reading tools once. Repeated visits should plateau.
    print("Listeners on first load, after 4 visits and after 8 visits", before, warm, after, flush=True)
    assert after == warm, (warm, after)
    return {"initial": before, "warm": warm, "after": after}


def check_early_visit(page, base):
    # Start on the very first frame in which Swup can intercept a click.
    # The anime filter needs its incoming page script to run even on this path.
    page.add_init_script("""(() => {
        function visit() {
            if (!window.swup || !document.getElementById('swup-container')) {
                requestAnimationFrame(visit);
                return;
            }
            window.swup.navigate('/anime/');
        }
        requestAnimationFrame(visit);
    })()""")
    page.goto(base + "/", wait_until="commit")
    page.wait_for_selector("#anime-list-container[data-filters-ready]", state="attached")
    page.wait_for_function("!document.documentElement.classList.contains('is-changing')")
    page.locator('.anime-filter-tag[data-status="completed"]').click()
    page.wait_for_selector('.anime-filter-tag[data-status="completed"].anime-active')


def check(browser, base, width, path, args):
    mobile = width < 768
    page = browser.new_page(
        viewport={"width": width, "height": 844 if mobile else 900},
        device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile,
    )
    page.set_default_timeout(15000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    install_routes(page, base)
    page.add_init_script(f"({OBSERVE})()")
    session = page.context.new_cdp_session(page)
    if args.latency:
        session.send("Network.enable")
        session.send("Network.emulateNetworkConditions", {
            "offline": False, "latency": args.latency,
            "downloadThroughput": 1250000, "uploadThroughput": 400000,
        })
    page.goto(base + path, wait_until="domcontentloaded")
    page.wait_for_function("!!window.swup && !!document.getElementById('scheme-switch')")
    page.evaluate("document.fonts.ready")
    if path != "/":
        page.wait_for_selector("#post-container[data-blocks-measured]")
    page.wait_for_timeout(600)
    data = page.evaluate(LOAD)
    data["cls"] = round(data["cls"], 4)
    print(width, path, data, flush=True)
    expected = int(path == "/" or width >= 1280)
    assert data["banner_hints"] == data["banner_loads"] == expected and data["matched"], data
    assert data["formula_hints"] == int(path != "/" and width < 1280), data
    assert data["formula_loads"] == int(path != "/"), data
    assert data["math_font_hints"] == 2 * data["formula_hints"] and data["math_fonts_reused"], data
    assert data["code_hints"] == int(path != "/" and width < 1280), data
    assert data["code_loads"] == int(path != "/"), data
    if path == "/" and width in (args.widths[0], args.widths[-1]):
        data["navigation"] = check_repeated_visits(page, session)
        check_early_visit(page, base)
        data["early_visit"] = True
    if path == "/number-theory/":
        data["toolbar"] = toolbar(page, width, args.screenshots)
    assert not errors, errors
    page.close()
    return data


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:4321")
    parser.add_argument("--widths", type=int, nargs="+", default=[1440, 1024, 390])
    parser.add_argument("--latency", type=int, default=0, help="Optional simulated RTT in ms at 10 Mbit/s")
    parser.add_argument("--report", type=Path)
    parser.add_argument("--screenshots", type=Path)
    parser.add_argument("--executable")
    args = parser.parse_args()
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.executable)
        results = {
            width: {path: check(browser, args.base.rstrip("/"), width, path, args)
                    for path in ("/", "/number-theory/", "/MoeCTF2025-Crypto-wp/")}
            for width in args.widths
        }
        browser.close()
    if args.report:
        args.report.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    print("Cold load and toolbar checks passed.")


if __name__ == "__main__":
    main()
