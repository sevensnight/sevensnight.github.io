# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""用临时博客回归测试管理后台。运行 uv run tests/browser/check_admin_controls.py [--edge]。"""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from pathlib import Path
from shutil import copyfile
from subprocess import PIPE, Popen
from tempfile import TemporaryDirectory

from playwright.sync_api import Page, expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
FRIEND = "https://yuyangq233-arch.github.io/"
START = """
import { createEditor } from './scripts/admin/server.mjs';
import { musicPlayerConfig } from './src/config/musicConfig.ts';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const root = process.argv[1];
const tracks = Array.from({length: 51}, (_, i) => ({
  id: i+1, title: '测试条目 ' + i, artist: '示例', pic: '', duration: 60
}));
writeFileSync(join(root, 'public/music/playlist.json'),
  JSON.stringify({version: 1, playlistId: musicPlayerConfig.id, tracks}));
const server = createEditor(root, () => { throw Error('测试禁用联网刷新'); }, { backupDirectory: process.argv[2] });
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
"""


@contextmanager
def temporary_editor(*, built_css=False):
    """Use only synthetic posts. Even a real form submission writes to the fixture."""
    with TemporaryDirectory(prefix="mizuki-picker-") as folder, TemporaryDirectory(prefix="mizuki-backups-") as backup:
        root = Path(folder)
        for name in ("src/content/posts", "public/music", "src/config"):
            (root / name).mkdir(parents=True)
        if built_css:
            dest = root / "dist/_astro"
            dest.mkdir(parents=True)
            for name in ("MainGridLayout", "Markdown", "expressive-code"):
                css = next((ROOT / "dist/_astro").glob(name + ".*.css"))
                copyfile(css, dest / css.name)
        for file in ("src/data/friends.ts", "public/favicon/avatar-64.png"):
            (root / file).parent.mkdir(parents=True, exist_ok=True)
            copyfile(ROOT / file, root / file)
        (root / "src/data/anime.ts").write_text("export const localAnimeList = [];", encoding="utf-8")
        (root / "src/config/siteConfig.ts").write_text(
            "export const siteConfig = {themeColor: {hue: 260, fixed: false}};", encoding="utf-8")
        for i, category in enumerate(("随记", "Travel Notes", "非常长的分类名称用于小屏测试")):
            (root / f"src/content/posts/example-{i}.md").write_text(
                f"---\ntitle: 样例{i}\npublished: 2025-09-2{i}\ncategory: {category}\n"
                f"series: 旅行随记\nseriesOrder: {i+1}\n---\n示例正文\n", encoding="utf-8")
        command = ["node", "--experimental-strip-types", "--input-type=module", "-e", START, str(root), backup]
        with Popen(command, cwd=ROOT, stdin=PIPE, stdout=PIPE, text=True) as server:
            try:
                port = server.stdout.readline().strip()
                if not port.isdigit():
                    raise RuntimeError("临时管理后台启动失败")
                yield f"http://127.0.0.1:{port}"
            finally:
                server.terminate()
                server.wait(timeout=10)


def aligned(page: Page, selector: str):
    delta = page.locator(selector).evaluate(
        """e => {
            const icon = e.parentElement.querySelector('button svg, svg:last-child');
            const a = e.getBoundingClientRect(), b = icon.getBoundingClientRect();
            return b.height ? Math.abs(a.top + a.height/2 - b.top - b.height/2) : Infinity;
        }""")
    assert delta <= 0.5, (selector, delta)


def on_screen(page: Page, field: str):
    popup = page.locator("#field-popup")
    expect(popup).to_be_visible()
    bounds, anchor = popup.bounding_box(), page.locator(field).bounding_box()
    assert bounds["x"] >= 0 and bounds["y"] >= 0, bounds
    for axis, size in (("x", "width"), ("y", "height")):
        assert bounds[axis] + bounds[size] <= page.viewport_size[size] + 1, bounds
    assert (bounds["y"] >= anchor["y"] + anchor["height"] - 1 or
            bounds["y"] + bounds["height"] <= anchor["y"] + 1), (bounds, anchor)
    if popup.get_attribute("role") == "dialog":
        assert popup.evaluate("e => e.scrollHeight <= e.clientHeight + 1"), "日历不应遮住底部操作"


def exercise(page: Page, url: str):
    errors, modules = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.on("request", lambda r: modules.append(r.url) if r.url.endswith("/pickers.js") else None)
    page.route("**/*", lambda route: (
        route.continue_() if route.request.url.startswith(url + "/") else route.abort()))
    page.set_default_timeout(7000)
    page.goto(url, wait_until="domcontentloaded")
    loc = page.locator
    key = page.keyboard.press
    loc("#rows").wait_for()
    assert not modules, "列表首屏不应加载日期模块"
    aligned(page, ".select-filter select")
    loc(".select-filter select").select_option(label="Travel Notes")
    expect(loc("[data-index]")).to_have_count(1)
    loc(".select-filter select").select_option(value="")
    loc("#add").click()
    published, updated = loc("#field-published"), loc("#field-updated")
    published.wait_for()
    assert len(modules) == 1
    for name in ("published", "updated", "category"):
        aligned(page, "#field-" + name)
    loc("[name=title]").fill("日历回归")
    loc("[name=permalink]").fill("calendar-test")
    loc("#body").fill("仅保存在临时目录。")
    published.fill("20250229")
    loc("button[type=submit]").click()
    expect(published).to_be_focused()
    assert not published.evaluate("e => e.validity.valid")
    published.fill("2024/2/29")
    updated.fill("2024-02-28")
    expect(published).to_have_value("2024-02-29")
    assert not updated.evaluate("e => e.validity.valid")
    loc("button[aria-label=选择更新日期]").click()
    loc("[data-clear]").click()
    expect(updated).to_have_value("")
    assert updated.evaluate("e => e.validity.valid")
    published.press("ArrowDown")
    on_screen(page, "#field-published")
    key("ArrowRight")
    expect(loc("[data-cell='2024-03-01']")).to_be_focused()
    key("PageUp")
    expect(loc("[data-cell='2024-02-01']")).to_be_focused()
    key("Escape")
    expect(published).to_have_value("2024-02-29")
    published.fill("2025-09-26")
    loc("button[aria-label=选择发布日期]").click()
    expect(loc("[data-cell][aria-pressed=true]")).to_have_text("26")
    loc(".period").click()
    loc(".period").click()
    loc("[data-cell][aria-label='2025年']").click()
    loc("[data-cell][aria-label='2025年9月']").click()
    loc("[data-cell='2025-09-27']").click()
    expect(published).to_have_value("2025-09-27")
    updated.fill("20250930")
    category = loc("#field-category")
    category.fill("trav")
    on_screen(page, "#field-category")
    expect(loc("[role=option]")).to_have_text("Travel Notes")
    key("ArrowDown")
    key("Enter")
    expect(category).to_have_value("Travel Notes")
    loc("summary").first.click()
    aligned(page, "#field-series")
    loc("button[aria-label=选择系列]").click()
    loc("[role=option]").first.click()
    expect(loc("#field-series")).to_have_value("旅行随记")
    loc("#field-series").fill("自由输入的系列")
    loc("[name=seriesOrder]").fill("8")
    key("Control+s")
    loc("#rows").wait_for()
    loc("[data-index]").filter(has_text="日历回归").click()
    expect(published).to_have_value("2025-09-27")
    expect(updated).to_have_value("2025-09-30")
    expect(category).to_have_value("Travel Notes")
    expect(loc("#field-series")).to_have_value("自由输入的系列")
    expect(loc("[name=seriesOrder]")).to_have_value("8")
    print("PASS  日期校验、闰日跨月、年月切换、键盘选项、自由输入、保存和重开")

    loc("#back").click()
    loc("[data-appearance=dark]").click()
    loc("#palette").click()
    loc("#hue").fill("325")
    key("Escape")
    loc("#add").click()
    published.wait_for()
    expect(loc("html")).to_have_attribute("data-theme", "dark")
    for w, h in ((1440, 900), (1024, 720), (390, 844), (320, 630), (320, 520), (667, 375)):
        page.set_viewport_size({"width": w, "height": h})
        page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        if not loc("#post-options").is_visible():
            loc("#settings").click()
        loc("button[aria-label=选择更新日期]").click()
        on_screen(page, "#field-updated")
        expect(loc(".calendar-panel")).to_have_css("--hue", "325")
        key("Escape")
        expect(loc("#field-popup")).to_have_count(0)
        expect(loc("#post-options")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    loc("button[aria-label=选择发布日期]").click()
    loc("[data-now]").click()
    expected = page.evaluate("() => new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)")
    expect(published).to_have_value(expected)
    page.set_viewport_size({"width": 1280, "height": 800})
    loc("#back").click()
    loc("#rows").wait_for()
    print("PASS  深色及动态色相、6 组横竖屏尺寸、Escape、今天、弹层边界")

    def view(name):
        loc(f'nav [data-view="{name}"]').click()
        loc(f'nav [data-view="{name}"][aria-current]').wait_for(state="attached")

    view("albums")
    loc("#add").click()
    aligned(page, "#field-date")
    loc("[name=title]").fill("相册日期")
    loc("[name=id]").fill("sample-album")
    loc("#field-date").fill("2025.10.1")
    loc("button[aria-label=选择日期]").click()
    loc("[data-cell='2025-10-02']").click()
    loc("#file").set_input_files(str(ROOT / "public/favicon/avatar-64.png"))
    loc("#photos button").first.wait_for()
    loc("button[type=submit]").click()
    loc("[data-index]").filter(has_text="相册日期").click()
    expect(loc("#field-date")).to_have_value("2025-10-02")
    loc("#back").click()
    loc("#rows").wait_for()
    view("anime")
    loc("#add").click()
    aligned(page, "select[name=status]")
    loc("select[name=status]").select_option("watching")
    expect(loc("#sample-desc")).to_contain_text("在看")
    loc("#back").click()
    loc("#rows").wait_for()
    view("music")
    aligned(page, "#jump select")
    loc("#jump select").select_option("1")
    expect(loc(".jump-summary")).to_contain_text("51")
    view("friends")
    loc("[data-index]").filter(has_text="yuyangQ").click()
    expect(loc("[name=title]")).to_have_value("yuyangQ")
    expect(loc("[name=siteurl]")).to_have_value(FRIEND)
    assert not errors, errors
    assert len(modules) == 1, "模块应只加载一次"
    print("PASS  相册保存、追番状态、模拟列表分页、首次进入编辑器才加载控件")
    print("PASS  yuyangQ", FRIEND)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--edge", action="store_true", help="使用本机 Edge 的独立无头环境")
    args = parser.parse_args()
    with temporary_editor() as origin, sync_playwright() as app:
        browser = app.chromium.launch(channel="msedge" if args.edge else None)
        try:
            exercise(browser.new_page(
                viewport={"width": 1366, "height": 860}, service_workers="block",
                locale="zh-CN", timezone_id="Asia/Shanghai" if args.edge else "America/Los_Angeles",
                reduced_motion="reduce",
            ), origin)
        finally:
            browser.close()
