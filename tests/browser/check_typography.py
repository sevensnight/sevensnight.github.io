# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Source mapping and device layout measurements against an isolated article."""
from argparse import ArgumentParser
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from check_admin_controls import temporary_editor

SAMPLE = """## 雨后去看海

从 $12$ 楼出发，经过 $B$ 门，路边写着 $\\text{晴天}$，车票上的日期是 `day`。

参数说明：`width` 表示目标宽度，`height` 表示目标高度，`alt` 是图片描述，`fit` 控制裁切方式，`size` 用来决定输出大小。

- 第一次到海边，正好赶上日出。
- 第一艘船慢慢驶出了港口。
- 我们在灯塔下看了很久的海。
- 潮水刚刚淹没石阶最下面一级。
- 天色变亮了。

<p style="min-width:1040px">这是一段超过正文宽度的文字。</p>

这段文字里有 `sun`、`sky`、`sea`、`moon`、`star` 和 `cloud`。

<p style="width:42px"><code>ABCDEFGHIJKL</code></p>

| 名称 | 内容 |
| ---- | ---- |
| 开始 | 晚上 |

$$
a+b=c
$$


~~~text
$7$ 与 `sky` 等
~~~
"""


def test_layout(shots=None, built_css=False):
    with temporary_editor(built_css=built_css) as origin, sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(locale="zh-CN", viewport={"width": 1440, "height": 940})
        page.set_default_timeout(14000)
        errors = []
        page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
        page.on("pageerror", lambda e: errors.append(str(e)[:120]))
        page.goto(origin)
        q = page.locator
        q("#add").click()
        q(".title").fill("雨后去看海")
        q("#body").fill(SAMPLE)
        q("#body").evaluate("el => el.scrollTop = 0")
        with page.expect_response(lambda r: r.url == origin + "/api" and r.request.post_data_json.get("checkLayout")) as response:
            q("#layout-check").click()
        rendered = response.value.json()
        q('#layout-panel:not([aria-busy]):not([hidden])').wait_for()
        expect(q("#audit-status")).to_contain_text("4 种屏宽")
        expect(q("#audit-summary")).to_contain_text("1 处需复核")
        assert q(".audit-row").evaluate_all("els=>els.map(el=>el.dataset.kind)") == [
            "overflow", "notation", "mixed", "parameters", "bullets", "dense", "broken"]
        assert q("iframe.audit-meter").count() == 0
        expect(q('[data-kind="overflow"]')).to_contain_text("第 13 行")
        expect(q('[data-kind="broken"]')).to_contain_text("第 17 行")
        # Use the local article renderer and layout measurements for a
        # simulated confirmation, without creating a Git commit or a push.
        report = page.evaluate("""async ([sample, rendered]) => {
            const {reviewPublication} = await import('/typography.js');
            const api = async (name, args) => {
                if (name === 'publishLayout') return {source: sample};
                if (name === 'preview') {
                    const article = document.querySelector('#body');
                    if (article.value !== args.body) throw Error('wrong draft');
                    return rendered;
                }
                throw Error('unexpected request');
            };
            const result = await reviewPublication({
                api, details:{}, paths:['src/content/posts/example-0.md'],
                signal:new AbortController().signal, status:document.createElement('p')
            });
            return result;
        }""", [SAMPLE,rendered])
        assert "第 13 行" in report and "内容越界" in report and "第 17 行" not in report, report
        if shots:
            page.screenshot(path=shots/"typography.png")
        q('[data-screen="390"]').click()
        q('[data-kind="notation"] [data-inspect]').click()
        q(".audit-preview").wait_for()
        frame = page.frame_locator(".audit-preview")
        expect(frame.locator(".layout-target")).to_contain_text("晴天")
        expect(frame.locator("article")).to_have_css("width", "317px")
        q("#audit-large").check()
        expect(frame.locator("article")).to_have_css("font-size", "19.6px")
        if shots:
            page.screenshot(path=shots/"device.png")
        page.evaluate("""() => {
            document.documentElement.style.setProperty('--hue','139');
            document.documentElement.dataset.theme = 'dark';
        }""")
        expect(frame.locator("html")).to_have_attribute("data-theme","github-dark")
        assert frame.locator("html").evaluate("e=>e.style.getPropertyValue('--hue').trim()") == "139"
        q("#audit-locate").click()
        expect(q("#body")).to_be_focused()
        assert q("#body").evaluate("el=>el.selectionStart") == SAMPLE.index("$12$")
        q('[data-kind="notation"] [data-ignore]').click()
        expect(q('[data-kind="notation"]')).to_have_count(0)
        expect(q("#body")).to_have_value(SAMPLE)
        q('[data-reset]').click()
        expect(q('[data-kind="notation"]')).to_have_count(1)
        q("#body").fill("## 清晨\n\n修订中…")
        q("#body").fill("## 清晨\n\n山间的春天。")
        expect(q("#audit-status")).to_contain_text("已消除 7 处")
        expect(q("#audit-results")).to_contain_text("没有待复核项")
        page.set_viewport_size({"width": 320, "height": 688})
        q("#body").fill(SAMPLE)
        q("#layout-check").click()
        q('#layout-panel:not([aria-busy]):not([hidden])').wait_for()
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        q('[data-kind="overflow"] [data-locate]').first.click()
        expect(q("#body")).to_be_visible()
        assert not errors, errors
        print("PASS 8 layouts, 7 signals, source line, preview, 140%, ignore, recheck and mobile")
        browser.close()


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--shots", type=Path)
    parser.add_argument("--built-css", action="store_true")
    args = parser.parse_args()
    test_layout(args.shots, args.built_css)
