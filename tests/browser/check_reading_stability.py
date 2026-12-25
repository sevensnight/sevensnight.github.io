# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Anchor and sentence restoration under deliberately late layout changes."""
from argparse import ArgumentParser
from playwright.sync_api import sync_playwright

from check_study_tools import ARTICLE, article_shell


def check(browser, base, width):
    context = browser.new_context(viewport={"width": width, "height": 840}, locale="zh-CN", reduced_motion="reduce")
    p = context.new_page()
    p.set_default_timeout(8500)
    errors = []
    p.on("pageerror", lambda error: errors.append(str(error)[:120]))
    text = "".join("山路的第" + str(i) + "个转弯，能看到港口和灯塔。" for i in range(1, 145))
    target = '<h2 id="evening">傍晚的海岸</h2>'
    fixture = article_shell().replace(target, target + '<p id="long-sentence">' + text + '</p>')
    p.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/")
            and r.request.resource_type != "media" else r.abort())
    p.route(base + ARTICLE, lambda r:r.fulfill(content_type="text/html;charset=utf-8",body=fixture))
    p.add_init_script("""window.scriptedScrolls = 0;
        for (const [host, name] of [[window,'scrollBy'], [window,'scrollTo'], [Element.prototype,'scrollIntoView']]) {
            const original = host[name];
            host[name] = function(...args) {
                window.scriptedScrolls++;
                return original.apply(this, args);
            };
        }""")
    p.goto(base + ARTICLE + "#evening", wait_until="networkidle")
    q = p.locator
    top = lambda: q("#evening").bounding_box()["y"]
    def shift(height):
        p.evaluate("""height => {
            document.documentElement.style.overflowAnchor = "none";
            const pad = document.createElement('div');
            pad.style.height = height+'px';
            document.getElementById('quote').before(pad);
        }""", height)
        p.wait_for_timeout(290)
    before = top()
    shift(401)
    assert abs(top()-before) < 4 and 55 <= before < 136, (before,top())
    p.evaluate("""() => {
        document.querySelector('[data-code-key="dawn1"] .collapse-toggle-btn').click();
    }""")
    p.wait_for_timeout(270)
    assert abs(top()-before) < 4, (top(),before)
    p.mouse.move(width//2,450)
    p.mouse.wheel(0,300)
    p.wait_for_timeout(370)
    after = top()
    assert after < before - 140, (before,after)
    # Browser scroll anchoring / off-screen content-visibility can retain the
    # new location. The site itself must never scroll back after the wheel.
    calls = p.evaluate("window.scriptedScrolls")
    shift(510)
    assert p.evaluate("window.scriptedScrolls") == calls and abs(top()-before)>100, (after,top())
    print(width,"late layout, expanded block, scroll cancellation",flush=True)
    p.evaluate("""() => {
        history.replaceState({}, '', location.pathname);
        const el = document.getElementById("long-sentence");
        const r = document.createRange();
        r.setStart(el.firstChild,1200); r.setEnd(el.firstChild,1201);
        window.scrollBy({top:r.getBoundingClientRect().top - 79,behavior:"instant"});
    }""")
    p.wait_for_timeout(680)
    progress = p.evaluate("path=>JSON.parse(localStorage.getItem('reading:'+path))",ARTICLE)
    point = progress["point"]
    assert point["char"] > 950 and "&" not in str(progress) and "港口" not in str(progress)
    def line():
        return p.evaluate("""offset=>{
            const range = document.createRange();
            range.setStart(document.querySelector('#long-sentence').firstChild,offset);
            range.setEnd(document.querySelector('#long-sentence').firstChild,offset+1);
            return range.getBoundingClientRect().top;
        }""",point["char"])
    baseline = line()
    assert abs(baseline-88)<36
    p.set_viewport_size({"width": 768 if width == 390 else 390, "height": 780})
    p.wait_for_timeout(680)
    assert abs(line()-baseline)<8, ("resize",baseline,line())
    p.evaluate("""() => {
        const input = document.querySelector('#reading-prefs [name=size]');
        input.value = "140";
        input.dispatchEvent(new Event('input',{bubbles:true}));
    }""")
    p.wait_for_timeout(580)
    assert abs(line()-baseline)<8, ("size",baseline,line())
    p.evaluate("document.querySelector('#post-container [data-reader=focus]').click()")
    p.wait_for_timeout(630)
    assert abs(line()-baseline)<8, ("focus",baseline,line())
    print(width,"orientation, size, focus, character y",round(baseline),round(line()),flush=True)
    p.evaluate("document.querySelector('#post-container [data-compare]').click()")
    q(".reference-pane.pinned").wait_for()
    base_line = line()
    shift(380)
    p.keyboard.press("Escape")
    q(".reference-pane").wait_for(state="detached")
    p.wait_for_timeout(350)
    assert abs(line()-base_line)<8, ("compare",base_line,line())
    p.evaluate("""([path,saved])=>{
        window.dispatchEvent(new Event('wheel'));
        localStorage.setItem('reading:'+path,JSON.stringify(saved));
    }""",[ARTICLE,progress])
    restored = context.new_page()
    restored.on("pageerror", lambda error: errors.append(str(error)[:120]))
    restored.set_default_timeout(8500)
    restored.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/")
                   and r.request.resource_type != "media" else r.abort())
    restored.route(base + ARTICLE, lambda r:r.fulfill(content_type="text/html;charset=utf-8",body=fixture))
    restored.set_viewport_size({"width": width, "height": 850})
    p = restored
    q = p.locator
    p.goto(base+ARTICLE,wait_until="networkidle")
    q('[data-reader="resume"]').click()
    p.wait_for_timeout(480)
    assert abs(line()-baseline)<8, ("restore",baseline,line())
    assert not errors, errors
    print(width, "comparison return and saved sentence",flush=True)
    # Save while reading a line initially absent from the DOM. On a new
    # visit, resume must expand exactly its block before measuring the row.
    p.goto(base+ARTICLE+"#code-dawn1-L94", wait_until="networkidle")
    target_row = q('[data-code-key="dawn1"] .ec-line').nth(93)
    target_row.wait_for()
    target_row.evaluate("""el => {
        window.dispatchEvent(new Event("wheel"));
        history.replaceState({}, '', location.pathname);
        window.scrollBy({top:el.getBoundingClientRect().top-79,behavior:"instant"});
    }""")
    p.wait_for_timeout(620)
    code_position = p.evaluate("path=>JSON.parse(localStorage.getItem('reading:'+path))",ARTICLE)
    assert code_position["point"]["row"] == 93, code_position
    p.goto("about:blank")
    p.goto(base+ARTICLE,wait_until="networkidle")
    assert q('[data-code-key="dawn1"] .ec-line').count() == 10
    q('[data-reader="resume"]').click()
    target_row.wait_for()
    p.wait_for_timeout(390)
    assert abs(target_row.bounding_box()["y"]-79)<6
    assert q('[data-code-key="evening2"] .ec-line').count() == 10
    assert not errors,errors
    print(width,"resume inside deferred line 94",flush=True)
    context.close()


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--base",required=True)
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in (1440,390):
            check(browser,args.base.rstrip("/"),width)
        browser.close()
