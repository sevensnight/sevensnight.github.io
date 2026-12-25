# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.57.0"]
# ///
"""Disk and file recovery using isolated editor data and fresh browser sessions."""
from playwright.sync_api import expect, sync_playwright
from check_admin_controls import ROOT, temporary_editor
from argparse import ArgumentParser
from pathlib import Path
from base64 import b64decode
import json

def test_backups(shots=None):
    with temporary_editor() as origin, sync_playwright() as pw:
        browser = pw.chromium.launch()
        errors = []

        def fresh():
            p = browser.new_page(viewport={"width": 1390, "height": 884}, locale="zh-CN")
            p.set_default_timeout(8000)
            p.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
            p.on("pageerror", lambda err: errors.append(str(err)[:135]))
            p.goto(origin)
            p.locator("#add").wait_for()
            return p

        page = fresh()
        page.locator("#add").click()
        page.locator(".title").fill("沿着海岸线，去看清晨的灯塔")
        page.locator("#body").fill("## 清晨\n\n第一缕阳光照在海面上。")
        image = ROOT / "public/favicon/avatar-64.png"
        page.locator("#file").set_input_files(image)
        page.locator("#photos button").first.click()
        page.locator("#keep-draft").click()
        expect(page.locator("#changes")).to_contain_text("已暂存")
        original = page.locator("#body").input_value()
        page.locator("#body").fill(original + "\n\n## 傍晚\n\n归航的船。")
        page.locator("#keep-draft").click()
        expect(page.locator("#changes")).to_contain_text("已暂存")
        page.close()
        page = fresh()
        q = page.locator
        q('[data-view="backups"]').click()
        expect(q(".studio-main")).to_contain_text("2 个版本")
        expect(q(".studio-main")).to_contain_text("仅磁盘")
        if shots:
            page.screenshot(path=shots / "drafts.png")
        q(".studio-main").click()
        expect(q("#backup-diff")).to_contain_text("归航的船")
        q("#backup-version").select_option("1")
        expect(q("#backup-diff")).to_contain_text("清晨")
        expect(q("#backup-diff")).not_to_contain_text("归航的船")
        q(".backup-images img").first.wait_for()
        page.wait_for_function("document.querySelector('.backup-images img').naturalWidth === 64")
        q("#backup-compare").check()
        expect(q("#backup-diff .minus").filter(has_text="归航的船")).to_have_count(1)
        if shots:
            page.screenshot(path=shots / "version.png")
        with page.expect_download() as event:
            q("#backup-export").click()
        path = event.value.path()
        pack = json.loads(path.read_text("utf-8"))
        assert b64decode(pack["entry"]["files"][0]["data"]) == image.read_bytes()
        q("#backup-restore").click()
        expect(q(".studio-main")).to_have_count(2)
        q("#open-drafts").click()
        q("[data-resume]").first.click()
        expect(q("#body")).to_have_value(original)
        expect(q("#cover")).to_be_visible()
        assert q("#cover").evaluate("e=>e.naturalWidth") == 64
        q("#back").click()
        q('[data-view="backups"]').click()
        q("#backup-file").set_input_files({"name": "mydraft.json","mimeType": "application/json","buffer": path.read_bytes()})
        expect(q("#backup-diff")).to_contain_text("清晨")
        q("#backup-restore").click()
        expect(q(".studio-main")).to_have_count(3)
        page.set_viewport_size({"width": 320, "height": 678})
        page.wait_for_timeout(300)
        if shots:
            page.screenshot(path=shots / "draft-small.png")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        assert not errors, errors
        print("PASS independent browser, earlier version, lossless photo, JSON restore, new copies and 320px")
        browser.close()

if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--shots",type=Path)
    test_backups(parser.parse_args().shots)
