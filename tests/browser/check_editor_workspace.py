# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Private drafts, crash recovery, version conflicts and sandboxed blog preview."""
from playwright.sync_api import expect, sync_playwright

from check_admin_controls import ROOT, temporary_editor


def test_editor():
    with temporary_editor() as origin, sync_playwright() as pw:
        browser = pw.chromium.launch()
        context = browser.new_context(locale="zh-CN", viewport={"width": 1366, "height": 900})
        external, errors = [], []

        def allow_local(route):
            if route.request.url.startswith(origin + "/"):
                return route.continue_()
            external.append(route.request.resource_type)
            route.abort()

        def editor(accept=True):
            p = context.new_page()
            p.set_default_timeout(14000)
            if accept:
                p.on("dialog", lambda dialog: dialog.accept())
            p.on("pageerror", lambda e: errors.append(str(e)[:150]))
            p.goto(origin, wait_until="domcontentloaded")
            p.locator("#add").wait_for()
            return p

        context.route("**/*", allow_local)
        page = editor()
        q = page.locator
        q("#add").click()
        q(".title").fill("旅行手记")
        q('[name="permalink"]').fill("morning")
        q('#body').fill("## 清晨\n\n海边的第一缕阳光。")
        q("#file").set_input_files(ROOT / "public/favicon/avatar-64.png")
        q("#photos button").first.click()
        q('#changes[data-saved="true"]').wait_for()
        page.reload(wait_until="domcontentloaded")
        q(".draft-alert").wait_for()
        assert q("[data-index]").filter(has_text="旅行手记").count() == 0
        q(".draft-alert").click()
        q("[data-resume]").first.click()
        q("#cover").wait_for()
        assert "海边" in q("#body").input_value()
        assert q('[name=image]').input_value().startswith("./images/")
        print("PASS  标签页重开后恢复正文、封面和待上传图片，私稿未进入项目", flush=True)

        stale = editor()
        stale.locator(".draft-alert").click()
        stale.locator("[data-resume]").first.click()
        stale.locator("#cover").wait_for()
        v1 = q("#body").input_value()
        q("#body").fill("第二版\n" + v1)
        page.keyboard.press("Control+s")
        q('#changes[data-saved="true"]').wait_for()
        stale.locator("#body").fill("另一个窗口的修改")
        stale.keyboard.press("Control+s")
        expect(stale.locator("#toast")).to_contain_text("标签页")
        stale.locator("#draft-history").click()
        stale.locator("#version-copy").click()
        stale.locator("#version-copy").wait_for(state="detached")
        stale.close()
        q("#draft-history").click()
        expect(q("#revision-diff")).to_contain_text("第二版")
        q("#restore-draft").click()
        q("#restore-draft").wait_for(state="detached")
        assert q("#body").input_value() == v1
        print("PASS  并发暂存冲突、独立副本、版本对比和回滚", flush=True)

        source = ("## 清晨\n\n正文和 $x^2$。\n\n:::tip\n准备出发\n:::\n\n```js\nconst x=42\n```\n\n"
                  + "相片放在 `(x, y)`，设置 `width` 和 `height`。\n\n"
                  + ":::parameters[图片设置]\n\n- `width`：宽度。\n- `height`：高度。\n:::\n\n"
                  + v1 + "\n\n![外链](https://example.invalid/test.png)\n\n"
                  + "<script>window.snExecuted=1</script>\n\n" + "更多段落。\n\n" * 58)
        source += "\n\n" + "这是一行很长的旅行笔记。" * 220 + "\n\n抵达终点\n\n" + "散步。\n\n" * 16
        q("#body").fill(source)
        q("#split").click()
        q(".preview h2").first.wait_for()
        q('[data-full="true"]').click()
        frame = page.frame_locator(".preview-pane iframe")
        frame.locator(".ec-line").first.wait_for(timeout=24000)
        frame.locator("img[data-image]").first.wait_for()
        assert frame.locator(".katex").count() and frame.locator(".bdm-tip").count()
        assert frame.locator(".prose-coordinate").count() == 1
        assert frame.locator(".prose-meaning").count() == 2
        assert frame.locator("article").evaluate("""article => {
            const bodyFont = getComputedStyle(article).fontFamily;
            return [...article.querySelectorAll('.prose-sequence,.prose-meaning,.prose-parameter-title')]
                .every(el => getComputedStyle(el).fontFamily === bodyFont);
        }""")
        assert not frame.locator("script,iframe,object,[onerror],a[href]").count()
        assert q(".preview-pane iframe").get_attribute("sandbox") == "allow-same-origin"
        frame.locator("p").first.click()
        assert q("#body").evaluate("b=>b.selectionStart") == source.index("正文")
        q("#body").evaluate("b=>b.scrollTop=700")
        page.wait_for_timeout(180)
        assert page.evaluate("document.querySelector('iframe').contentDocument.documentElement.scrollTop") > 120
        page.evaluate("document.querySelector('iframe').contentDocument.documentElement.scrollTop=0")
        page.wait_for_timeout(180)
        assert q("#body").evaluate("b=>b.scrollTop") < 10
        frame.get_by_text("抵达终点", exact=True).click()
        assert q("#body").evaluate("b=>b.selectionStart") == source.index("抵达终点")
        assert q("#body").evaluate("b=>b.scrollTop > b.scrollHeight * 0.68")
        q('#preview').click()
        for device, limit in (("mobile", 390), ("tablet", 768), ("desktop", 1366)):
            q(f'[data-device="{device}"]').click()
            assert q("iframe").bounding_box()["width"] <= limit + 1
        page.evaluate("document.documentElement.dataset.theme='dark';document.documentElement.style.setProperty('--hue','312')")
        page.wait_for_timeout(120)
        assert page.evaluate("""() => {
          const root = document.querySelector('iframe').contentDocument.documentElement;
          return root.classList.contains('dark') && getComputedStyle(root).getPropertyValue('--hue')==='312';
        }""")
        print("PASS  实际渲染、隔离、定位、双向滚动、三档尺寸和主题", flush=True)
        q("#edit-mode").click()
        q("#body").fill(v1)
        q("#project-save").click()
        q("#rows").wait_for()
        q("[data-index]").filter(has_text="旅行手记").first.click()
        q("#cover").wait_for()
        q("#body").fill(v1 + "\n末尾")
        page.keyboard.press("Control+s")
        q("#rows").wait_for()
        q("[data-index]").filter(has_text="旅行手记").first.click()
        q("#draft-history").click()
        q("#restore-draft").click()
        q("#restore-draft").wait_for(state="detached")
        assert "末尾" not in q("#body").input_value()
        page.keyboard.press("Control+s")
        q("#rows").wait_for()
        # Keep a private revision and change the file independently in a
        # second tab. Opening the recovery must show both versions first.
        q("[data-index]").filter(has_text="旅行手记").first.click()
        q("#body").fill(v1 + "\n未写回的版本")
        q("#keep-draft").click()
        q('#changes[data-saved="true"]').wait_for()
        other = editor()
        other.locator("[data-index]").filter(has_text="旅行手记").first.click()
        other.locator("#body").fill(v1 + "\n项目里的修改")
        other.keyboard.press("Control+s")
        other.locator("#rows").wait_for()
        other.close()

        # Reopening through a fresh tab also simulates an editor restart.
        recovered = editor()
        recovered.locator(".draft-alert").click()
        recovered.locator("[data-resume]").filter(has_text="文章副本").first.click()
        recovered.locator("#compare-conflict").click()
        expect(recovered.locator("#revision-diff")).to_contain_text("项目里的修改")
        expect(recovered.locator("#revision-diff")).to_contain_text("未写回的版本")
        recovered.keyboard.press("Escape")
        recovered.locator("#body").fill(v1 + "\n未写回的版本 II")
        recovered.keyboard.press("Control+s")
        recovered.locator('#changes[data-saved="true"]').wait_for()
        recovered.close()
        check = editor(accept=False)
        check.locator(".draft-alert").click()
        check.locator("[data-resume]").filter(has_text="文章副本").first.click()
        check.locator("#compare-conflict").wait_for()
        check.keyboard.press("Escape")
        prompts = []
        check.on("dialog", lambda d: (prompts.append(d.message), d.dismiss()))
        check.locator("#project-save").click()
        assert len(prompts) == 1 and "覆盖" in prompts[0]
        assert "未写回的版本 II" in check.locator("#body").input_value()
        check.close()
        page.close()
        page = editor()
        q = page.locator
        q("[data-index]").filter(has_text="旅行手记").first.click()
        assert "项目里的修改" in q("#body").input_value()
        q("#back").click()
        print("PASS  旧私稿检测项目文件变化、显示差异，取消后保留两个版本",flush=True)
        q('nav [data-view="resources"]').click()
        q("#asset-list .asset-row").first.wait_for()
        q("[data-details]").first.click()
        expect(q(".studio-dialog")).to_contain_text("旅行手记")
        sample = editor()
        sample.locator("#add").click()
        body = sample.locator("#body")
        add_note = sample.locator('[data-tool="code-note"]')
        add_note.click()
        assert ":::code-notes" in body.input_value()
        snippet = "~~~python\nw = 960\nh = 720\nprint(w, h)\n~~~"
        body.fill(snippet)
        body.evaluate("el => el.setSelectionRange(el.value.indexOf('h ='), el.value.indexOf('print') + 5)")
        add_note.click()
        sample.keyboard.insert_text("用宽度 $w$ 计算 $h = 3w/4$。")
        body.evaluate("el => el.setSelectionRange(11, 11)")
        add_note.click()
        sample.keyboard.insert_text("预览图宽度。")
        assert body.input_value().startswith(snippet)
        assert body.input_value().count(":::code-notes") == 1
        sample.locator("#split").click()
        preview = sample.frame_locator(".preview-pane iframe")
        marks = preview.locator(".code-note-marker")
        expect(marks).to_have_count(2, timeout=24000)
        marks.first.click()
        expect(preview.locator(".code-note-pop")).to_contain_text("预览图宽度")
        preview.get_by_label("下一条旁注").click()
        expect(preview.locator(".code-note-active")).to_have_count(2)
        expect(preview.locator(".code-note-pop .prose-variable")).to_have_text("w")
        expect(preview.locator(".code-note-pop .katex")).to_have_count(1)
        sample.keyboard.press("Escape")
        expect(preview.locator(".code-note-pop")).to_have_count(0)
        preview.locator(".code-note-ref").first.click()
        expect(preview.locator(".code-note-active")).to_have_count(1)
        assert preview.locator(".ec-line .code").all_text_contents() == snippet.splitlines()[1:-1]
        sample.close()
        print("PASS  代码旁注的行范围、预览、公式和双向定位", flush=True)
        assert not external, external
        assert not errors, errors
        print("PASS  显式写入项目、常规 Ctrl+S、已保存版本恢复、附件引用与零外部请求", flush=True)
        browser.close()


if __name__ == "__main__":
    test_editor()
