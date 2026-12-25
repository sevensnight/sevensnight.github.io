# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Portable reading records in two fresh browsers. No real accounts or media."""
import json
from argparse import ArgumentParser
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_study_tools import ARTICLE, article_shell


def check(browser, base, shots):
    errors = []
    html = article_shell()
    def page(width):
        p = browser.new_page(viewport={"width":width, "height":870}, locale="zh-CN", reduced_motion="reduce")
        p.set_default_timeout(10000)
        p.on("pageerror", lambda e: errors.append(str(e)[:150]))
        p.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/")
                and r.request.resource_type != "media" else r.abort())
        p.route(base + ARTICLE, lambda r:r.fulfill(content_type="text/html;charset=utf-8",body=html))
        p.route(base + "/api/reading-index.json", lambda r:r.fulfill(json=[
            {"paths":[ARTICLE, "/old-walk/"], "title":"清晨的散步", "date":"2025-08-01", "description":"海边散步"},
            {"paths":["/evening/"], "title":"海边的傍晚", "date":"2025-09-01", "description":"旅行手记"}]))
        p.goto(base + ARTICLE, wait_until="networkidle")
        return p

    def open_manager(p):
        p.locator('.reading-tools [data-study="library"]').first.click()
        p.locator('[data-sdo="data"]').click()
        p.locator('.reader-data input[data-group="marks"]').wait_for()

    def choose(p, data):
        p.locator("#reader-backup-file").set_input_files({
            "name": "example.json", "mimeType": "application/json",
            "buffer": json.dumps(data, ensure_ascii=False).encode("utf-8")})
        p.locator(".data-stats").wait_for()

    def apply(p):
        p.locator('[data-action="apply"]').click()
        expect(p.locator(".data-status")).to_contain_text("已合并")

    def export(p):
        with p.expect_download() as download:
            p.locator('[data-action="export"]').click()
        return json.loads(download.value.path().read_text(encoding="utf8"))

    def shot(p, name):
        if shots:
            p.wait_for_timeout(180)
            p.screenshot(path=shots / (name+".png"))
        assert p.locator(".reader-data").evaluate("""d=>d.scrollWidth<=d.clientWidth+1 &&
            d.querySelector('footer').getBoundingClientRect().bottom <= innerHeight+1 &&
            d.querySelector('.data-body').scrollWidth<=d.querySelector('.data-body').clientWidth+1""")

    first = page(1366)
    first.locator("#quote").evaluate("""p=>{
        p.scrollIntoView({block:'center',behavior:'instant'});
        const r=document.createRange();r.setStart(p.firstChild,2);r.setEnd(p.firstChild,9);
        const s=window.getSelection();s.removeAllRanges();s.addRange(r);
    }""")
    first.locator('.study-float [data-do="note"]').click()
    first.locator(".study-note textarea").fill("从灯塔往东走。")
    first.locator('.study-note [type=submit]').click()
    first.wait_for_function("CSS.highlights.get('reading-saved')?.size===1")
    first.evaluate("""path=>{
        localStorage.setItem('hue','142');
        localStorage.setItem('reading:'+path,JSON.stringify({heading:'walk',ratio:.4,percent:38,savedAt:101}));
        localStorage.setItem('reading:/removed/',JSON.stringify({heading:'not-in-file',ratio:0,percent:45}));
        localStorage.setItem('unrelated-setting','exclude-this');
    }""", ARTICLE)
    open_manager(first)
    first.locator('.data-body').wait_for()
    data = export(first)
    first.close()
    assert data["format"] == "sevensnight.reader"
    assert len(data["articles"]) == 1 and len(data["articles"][0]["marks"]) == 1
    assert "not-in-file" not in json.dumps(data) and "exclude-this" not in json.dumps(data)
    queue = data["music"]["queue"]
    data["music"]["ids"] = ["id/123", "id/123"]
    data["settings"] = {"theme":"dark", "hue":"142", "unrelated-setting":"ignore",
                        "blog:reading-settings":json.dumps({"paper":True,"numbers":False,"width":960,"size":115,"leading":1.9,"code":100})}
    data["articles"][0]["path"] = "/old-walk/"
    data["articles"].extend([{"path":"/removed/","favorite":True},{"path":"/evening/","later":True}])
    # Refuse one write after previous localStorage values and IndexedDB
    # requests were queued. A failed import must not leave partial state.
    full = page(1366)
    open_manager(full)
    before = export(full)
    choose(full, data)
    for select in full.locator("select[data-decision]").all():
        select.select_option("import")
    full.evaluate("""() => {
        const put = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (key === 'blog:reading-settings') {
                Storage.prototype.setItem = put;
                throw new DOMException('quota','QuotaExceededError');
            }
            return put.call(this, key, value);
        };
    }""")
    full.locator('[data-action="apply"]').click()
    expect(full.locator(".data-status")).to_contain_text("空间不足")
    full.locator('[data-action="cancel"]').click()
    assert export(full) == before
    full.close()
    second = page(1390)
    second.evaluate("localStorage.setItem('hue','285');localStorage.setItem('theme','light')")
    open_manager(second)
    shot(second,"reader-data")
    assert second.locator(".reader-data").evaluate("el=>el.offsetHeight<620")
    choose(second,data)
    expect(second.locator('[data-state="conflict"] b')).to_have_text("2")
    expect(second.locator('[data-state="invalid"] b')).to_have_text("2")
    assert second.evaluate("localStorage.getItem('hue')") == "285"
    assert not second.evaluate("CSS.highlights.has('reading-saved')")
    for select in second.locator("select[data-decision]").all():
        select.select_option("import")
    shot(second, "reader-compare")
    await_settings = "document.documentElement.style.getPropertyValue('--hue')==='142' && document.documentElement.classList.contains('dark')"
    apply(second)
    second.wait_for_function("CSS.highlights.get('reading-saved')?.size===1")
    second.wait_for_function(await_settings)
    assert second.evaluate("k=>localStorage.getItem(k)",queue) == '["id/123"]'
    assert not second.evaluate("localStorage.getItem('unrelated-setting')")
    expect(second.locator("#reading-prefs [name=size]")).to_have_value("115")
    again = export(second)
    assert len(again["articles"]) == 2
    current = next(row for row in again["articles"] if row["path"] == ARTICLE)
    assert current["position"]["percent"] == 38
    current["marks"][0]["note"] = "傍晚要带手电。"
    choose(second,again)
    expect(second.locator('[data-state="conflict"] b')).to_have_text("1")
    expect(second.locator('[data-action="apply"]')).to_be_disabled()
    second.locator("select[data-decision]").select_option("combine")
    shot(second, "reader-notes")
    second.set_viewport_size({"width":320, "height":714})
    shot(second,"reader-small")
    apply(second)
    result = export(second)
    article = next(row for row in result["articles"] if row["path"] == ARTICLE)
    assert len(article["marks"]) == 1 and article["marks"][0]["note"] == "从灯塔往东走。\n\n傍晚要带手电。"
    choose(second,again)
    expect(second.locator('[data-state="conflict"] b')).to_have_text("0")
    expect(second.locator('[data-action="apply"]')).to_be_disabled()
    second.locator('[data-action="cancel"]').click()
    choose(second,result)
    expect(second.locator('[data-state="new"] b')).to_have_text("0")
    expect(second.locator('[data-state="conflict"] b')).to_have_text("0")
    second.locator('[data-action="cancel"]').click()
    second.locator('[data-group="marks"]').uncheck()
    assert not any(row.get("marks") for row in export(second)["articles"])
    second.locator('[data-group="marks"]').check()
    legacy = {"version":1,"articles":[{"url":"https://sevensnight.github.io/evening/", "progress":61,
        "marks":[{"anchor":"walk","label":"散步","type":"heading","note":"<img src=x onerror=alert(1)>","time":101}]}]}
    choose(second,legacy)
    assert not second.locator(".reader-data img").count()
    apply(second)
    assert second.evaluate("JSON.parse(localStorage.getItem('reading:/evening/')).byPercent")
    second.locator('[data-action="close"]').click()
    expect(second.locator('[data-sdo="data"]')).to_be_focused()
    second.locator('[data-tab="marks"]').click()
    expect(second.locator(".study-row")).to_have_count(2)
    second.locator(".study-open").filter(has_text="手电").first.click()
    second.wait_for_function("location.hash.startsWith('#passage-')")
    assert not errors, errors
    print("PASS current/legacy imports, selective export, duplicate/merge, public catalogue, highlight, hue, reading settings, 320px")
    second.close()


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--base",required=True)
    parser.add_argument("--shots",type=Path)
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        check(browser, args.base.rstrip("/"), args.shots)
        browser.close()
