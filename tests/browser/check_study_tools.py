# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Reading tools against the built blog, with a known synthetic Markdown body."""
import json
import re
from argparse import ArgumentParser
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from check_scroll_performance import install_routes


ARTICLE = "/number-theory/"
ROOT = Path(__file__).resolve().parents[2]
WIDTHS = [(1440, 900), (810, 910), (390, 844), (320, 680)]


def article_shell():
    html = (ROOT / "dist" / ARTICLE.strip("/") / "index.html").read_text("utf-8")
    # Retain the released page shell, styles, router and scripts. Replace only
    # the body so tests never copy personal article text into diagnostics.
    start = re.search(r'<div\b[^>]*class="[^"]*\bcustom-md\b[^"]*\bmarkdown-content\b[^"]*"[^>]*>', html)
    assert start
    level = 1
    for tag in re.finditer(r"</?div\b[^>]*>", html[start.end():]):
        level += -1 if tag[0].startswith("</") else 1
        if not level:
            end = start.end() + tag.start()
            break
    else:
        raise AssertionError("Article body not found")

    def block(key, n, language):
        # Only the first ten lines are highlighted on load. Intentionally
        # omit the palette so the plain-text recovery path is exercised.
        values = ["findSunrise()" if i == n - 3 else f"day = {i}" for i in range(1, n + 1)]
        lines = "".join(f'<div class="ec-line"><div class="gutter"><div class="ln">{i}</div></div>'
                        f'<div class="code">{value}</div></div>'
                        for i, value in enumerate(values[:10], 1))
        tail = "\n".join(values[10:])
        return (f'<div class="expressive-code" data-code-key="{key}" data-code-line-count="{n}" '
                'data-collapse-preview style="--code-collapse-preview-lines:10">'
                f'<figure class="frame" data-language="{language}"><pre class="wrap"><code>'
                f'{lines}<div class="ec-tail" data-ec-start="11" data-ec-numbered="1">{tail}</div>'
                '</code></pre></figure></div>')

    content = (
        '<section class="markdown-section"><h2 id="walk">清晨的散步</h2>'
        '<p id="quote">山路尽头的小木屋，窗台上放着一壶热茶。</p>'
        '<p id="album">相册有 <span data-prose-tex="12">12</span> 张照片。</p>'
        '<p id="prints">冲印 <span data-prose-tex="12">12</span> 张。</p>'
        '<p>去海边散步，或者坐下来画一张旅行地图。</p>'
        '<span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics>'
        '<mn>1</mn><annotation encoding="application/x-tex">x^2+y^2=1</annotation></semantics></math></span>'
        '<span class="katex-html">x² + y² = 1</span></span></span>'
        '<p><img src="/favicon/avatar-64.png" width="64" height="64" alt="旅行头像"></p>'
        '<p>还可以参考<a data-content-link-kind="internal" id="cite-test" href="/archive/">往期记录</a>。</p>'
        + block("dawn1", 120, "python") + '</section>'
        '<section class="markdown-section"><h2 id="evening">傍晚的海岸</h2>'
        + '<p>一排脚印留在沙滩上。</p>' * 18 + block("evening2", 45, "js")
        + '<p>等晚霞映红海面。</p>' * 22 + '</section>')
    return html[:start.end()] + content + html[end:]


def check(browser, base, width, height, shots):
    page = browser.new_page(viewport={"width": width, "height": height}, locale="zh-CN", reduced_motion="reduce")
    page.set_default_timeout(9000)
    page.add_init_script("""Object.defineProperty(navigator,'clipboard',{value:{writeText: async s => { window.testCopied=s; }}})""")
    errors = []
    page.on("pageerror", lambda e: errors.append((urlsplit(page.url).path, str(e), str(e.stack)[:320])))
    install_routes(page, base)
    page.route("https://**/*twikoo**", lambda r: r.fulfill(
        headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"},
        json={"data": [], "count": 0, "success": True}))
    html = article_shell()
    page.route(base + ARTICLE, lambda r: r.fulfill(content_type="text/html;charset=utf-8", body=html))
    q = page.locator

    def snapshot(name):
        if shots:
            page.wait_for_timeout(200)
            page.screenshot(path=shots / f"study-{name}-{width}.png")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        if q(".study-panel[open]").count():
            assert q(".study-panel").evaluate("d=>d.scrollWidth<=d.clientWidth+1")
            assert q(".study-results").evaluate("d=>d.scrollWidth<=d.clientWidth+1")
            assert q(".study-panel footer").evaluate("d=>d.getBoundingClientRect().bottom <= innerHeight + 1")

    def panel(kind="index"):
        q(f'.reading-tools [data-study="{kind}"]').click()
        q(".study-panel[open]").wait_for()
        q(".study-panel .study-info").wait_for(state="hidden")

    def tab(name):
        q(f'.study-panel [data-tab="{name}"]').click()
        expect(q(f'.study-panel [data-tab="{name}"]')).to_have_attribute("aria-pressed", "true")

    def close():
        page.keyboard.press("Escape")
        q(".study-panel").wait_for(state="detached")

    page.goto(base + ARTICLE, wait_until="networkidle")
    q('[data-code-key="dawn1"].collapsed').wait_for()
    assert not page.evaluate("""performance.getEntriesByType("resource").some(r =>
        /reading-index|reference-panel|\\/panel\\.|\\/notes\\.|study\\..*css/.test(r.name))""")
    panel()
    snapshot("index")
    assert q(".study-panel nav").evaluate("n=>n.scrollWidth<=n.clientWidth+1")
    if width == 390:
        original_hue = page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--hue')")
        primary = q(".study-symbol").first.evaluate("n=>getComputedStyle(n).color")
        page.evaluate("document.documentElement.style.setProperty('--hue','320')")
        page.wait_for_function("color => getComputedStyle(document.querySelector('.study-symbol')).color !== color", arg=primary)
        page.evaluate("""() => {
            document.getElementById('scheme-switch').click();
        }""")
        page.wait_for_function("document.documentElement.classList.contains('dark')")
        page.wait_for_timeout(300)
        assert q(".study-symbol").first.evaluate("n=>getComputedStyle(n).color") != primary
        snapshot("dark")
        page.evaluate("""hue => {
            document.documentElement.style.setProperty('--hue', hue);
            document.getElementById('scheme-switch').click();
        }""", original_hue)
        page.wait_for_function("!document.documentElement.classList.contains('dark')")
        page.wait_for_function("color => getComputedStyle(document.querySelector('.study-symbol')).color === color", arg=primary)
    tab("formula")
    expect(q(".study-row")).to_have_count(1)
    expect(q("#prints span")).to_have_attribute("id", "math-8aukiy-2")
    q(".study-panel input[type=search]").fill("1")
    q('[data-sdo="copy"]').first.click()
    assert page.evaluate("window.testCopied==='x^2+y^2=1'")
    q('[data-sdo="bookmark"]').first.click()
    expect(q('[data-sdo="bookmark"]').first).to_have_attribute("aria-pressed", "true")
    tab("image")
    q(".study-open img").first.wait_for()
    tab("code")
    q(".study-panel input[type=search]").fill("findSunrise")
    expect(q(".study-options")).to_have_count(2)
    expect(q(".study-row").first).to_contain_text("117")
    expect(q('[data-code-key="dawn1"] .ec-line')).to_have_count(10)
    expect(q('[data-code-key="evening2"] .ec-line')).to_have_count(10)
    snapshot("search")
    q(".study-open").first.click()
    expect(q('[data-code-key="dawn1"] .line-picked')).to_have_count(1)
    page.wait_for_timeout(250)
    assert page.url.endswith("#code-dawn1-L117"), urlsplit(page.url).fragment
    frame = q('[data-code-key="dawn1"]')
    expect(frame.locator(".ec-line")).to_have_count(120)
    expect(frame.locator(".line-picked .code")).to_have_text("findSunrise()")
    expect(q('[data-code-key="evening2"] .ec-line')).to_have_count(10)
    assert "collapsed" not in frame.get_attribute("class").split()
    assert frame.locator(".line-picked").evaluate("n=>n.getBoundingClientRect().top>0&&n.getBoundingClientRect().top<innerHeight")
    frame.locator(".gutter").nth(118).click(modifiers=["Shift"])
    expect(frame.locator(".line-picked")).to_have_count(3)
    frame.locator('[data-code-action="line-link"]').click()
    assert page.evaluate("window.testCopied.endsWith('#code-dawn1-L117-L119')")
    direct = page.evaluate("window.testCopied")
    page.goto(base + "/", wait_until="domcontentloaded")
    page.goto(direct, wait_until="networkidle")
    expect(frame.locator(".line-picked")).to_have_count(3)
    snapshot("link")
    frame.locator('[data-code-action="menu"]').click()
    q('[data-code-action="save-code"]').click()
    q(".study-toast").wait_for()
    panel()
    tab("code")
    q(".study-panel input[type=search]").fill("findSunrise")
    expect(q(".study-row").first).to_contain_text("117")
    q('[data-sdo="compare"]').first.click()
    expect(q(".reference-pane .excerpt mark")).to_contain_text("117  findSunrise()")
    expect(q(".reference-pane footer a")).to_have_attribute("href", ARTICLE + "#code-dawn1-L117")
    q(".reference-pane footer a").click()
    expect(frame.locator(".line-picked")).to_have_count(1)
    page.go_back()
    expect(frame.locator(".line-picked")).to_have_count(3)
    page.go_forward()
    expect(frame.locator(".line-picked")).to_have_count(1)
    page.goto(base + ARTICLE + "#equation-1",wait_until="networkidle")
    assert q("#equation-1").evaluate("n=>n.getBoundingClientRect().top>0&&n.getBoundingClientRect().top<innerHeight")
    if width in (1440, 390):
        # Old links for "相册有 $12$ 张照片。" used all three KaTeX text
        # copies in the block key, and skipped the number in both offsets.
        page.goto(base + ARTICLE + "#math-8aukiy-2")
        expect(q("#prints .reading-destination")).to_have_text("12")
        for anchor, label in [
            ("passage-19fe4y5.0.5-19fe4y5.0.8-1nd84d9", "张照片"),
            ("passage-19fe4y5.0.0-19fe4y5.0.8-wtwztp", "相册有 12 张照片"),
        ]:
            page.goto(base + ARTICLE + "#" + anchor)
            page.wait_for_function("""s => {
                const h = CSS.highlights.get('reading-jump');
                return h && [...h][0]?.toString() === s;
            }""", arg=label)
        q("#album span").click()
        expect(q("dialog.math-viewer")).to_have_count(0)
    q("#quote").evaluate("""p=>{
        p.scrollIntoView({block:'center',behavior:'instant'});
        const r=document.createRange();r.selectNodeContents(p);
        const s=window.getSelection();s.removeAllRanges();s.addRange(r);
    }""")
    q('.study-float [data-do="link"]').click()
    assert page.evaluate("window.testCopied.includes('#passage-')")
    page.goto(base + ARTICLE,wait_until="networkidle")
    q("#quote").evaluate("""p=>{
        p.scrollIntoView({block:'center',behavior:'instant'});
        const r=document.createRange();r.setStart(p.firstChild,2);r.setEnd(p.firstChild,9);
        const s=window.getSelection();s.removeAllRanges();s.addRange(r);
    }""")
    q('.study-float [data-do="note"]').click()
    q(".study-note textarea").fill("清晨的灯光")
    q('.study-note [type=submit]').click()
    page.wait_for_function("CSS.highlights.get('reading-saved')?.size===1")
    page.reload(wait_until="networkidle")
    page.wait_for_function("CSS.highlights.get('reading-saved')?.size===1")
    panel("library")
    q('.study-quick [data-sdo="favorite"]').click()
    expect(q('.study-quick [data-sdo="favorite"]')).to_have_attribute("aria-pressed","true")
    q('.study-quick [data-sdo="later"]').click()
    expect(q('.study-quick [data-sdo="later"]')).to_have_attribute("aria-pressed","true")
    q('.study-quick [data-sdo="finished"]').click()
    expect(q('.study-quick [data-sdo="finished"]')).to_have_attribute("aria-pressed","true")
    tab("marks")
    expect(q(".study-row")).to_have_count(3)
    snapshot("notes")
    q('.study-panel input[type=search]').fill("清晨的灯光")
    expect(q(".study-row")).to_have_count(1)
    q('[data-sdo="edit"]').first.click()
    q(".study-note textarea").fill("清晨的灯光，归途")
    q('.study-note [type=submit]').click()
    expect(q(".study-open em").first).to_contain_text("归途")
    for fmt in ["md","json"]:
        with page.expect_download() as download:
            q(f'[data-sdo="{fmt}"]').click()
        data = download.value.path().read_text(encoding="utf-8")
        assert "清晨的灯光，归途" in data and "MT19937" not in data
        if fmt == "json":
            assert len(json.loads(data)["articles"][0]["marks"]) == 3
    q(".study-open").first.click()
    page.wait_for_function("location.hash.startsWith('#passage-')")
    page.wait_for_function("CSS.highlights.get('reading-jump')?.size===1")
    assert "清晨" not in page.url
    def navigate(path):
        page.evaluate("""path => new Promise(resolve => {
            document.addEventListener("swup:visit:end",()=>resolve(true),{once:true});
            window.swup.navigate(path);
        })""",path)
        page.wait_for_timeout(200)
        assert page.evaluate("document.querySelectorAll('style[data-study-ui]').length===1")

    navigate("/archive/")
    q(".shelf-toggle").first.click()
    q('[data-sdo="mode-favorite"]').click()
    expect(q(".study-row")).to_have_count(1)
    tab("marks")
    q('.study-open[href*="#code-"]').first.click()
    expect(frame.locator(".line-picked")).to_have_count(3)
    page.wait_for_timeout(650)
    assert frame.locator(".line-picked").first.evaluate("n=>n.getBoundingClientRect().top>0&&n.getBoundingClientRect().top<innerHeight")
    assert page.evaluate("document.querySelectorAll('style[data-study-ui]').length===1")
    page.wait_for_function("CSS.highlights.get('reading-saved')?.size===1")
    panel()
    tab("image")
    q(".study-open").first.click()
    page.wait_for_function("location.hash.startsWith('#figure-')")
    expect(q(".markdown-content img.reading-destination")).to_have_count(1)
    panel("library")
    tab("marks")
    page.once("dialog",lambda d:d.accept())
    q('[data-sdo="delete"]').first.click()
    expect(q(".study-row")).to_have_count(2)
    close()
    page.goto(base+"/MT19937/",wait_until="networkidle")
    assert not q('.reading-tools [data-study],.study-panel,.study-float').count()
    assert not page.evaluate("localStorage.getItem('reading:/MT19937/')")
    if width in (1440, 390):
        # The browser can scroll the raw pre before JS runs or select a
        # single match after hydration. Do not expand any other block.
        for fragment in ("#:~:text=findSunrise", ""):
            page.goto("about:blank")
            page.goto(base+ARTICLE+fragment, wait_until="networkidle")
            if not fragment:
                assert page.evaluate("window.find('findSunrise')")
            expect(frame.locator(".ec-line")).to_have_count(120)
            expect(frame.locator(".ec-line").nth(116)).to_be_in_viewport()
            if not fragment:
                assert page.evaluate("window.getSelection().toString() === 'findSunrise'")
            expect(q('[data-code-key="evening2"] .ec-line')).to_have_count(10)
        page.emulate_media(media="print")
        page.evaluate("window.dispatchEvent(new Event('beforeprint'))")
        expect(q(".ec-tail")).to_have_count(0)
        expect(q('[data-code-key="evening2"] .ec-line')).to_have_count(45)
    assert not errors,errors
    page.close()
    print("Study tools",width,"passed",flush=True)


def main():
    parser = ArgumentParser()
    parser.add_argument("--base",required=True)
    parser.add_argument("--shots",type=Path)
    parser.add_argument("--width",type=int)
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            for w,h in WIDTHS:
                if args.width is None or w == args.width:
                    check(browser,args.base.rstrip("/"),w,h,args.shots)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
