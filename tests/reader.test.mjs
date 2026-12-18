import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "node-html-parser";
import {
	outline,
	outlineVisibility,
} from "../src/components/features/toc/utils/outline.ts";
import {
	activeLine,
	parseLyrics,
	getLyrics,
} from "../src/components/widgets/music-player/lyrics.ts";
import { blockText, codeFileName } from "../src/scripts/code-tools.js";
import { showArticleDialog } from "../src/scripts/article-dialog.ts";
import {
	currentHeading,
	measurePosition,
	restorePosition,
	readPosition,
} from "../src/scripts/reading-position.ts";
import { hashTarget } from "../src/scripts/section-link.ts";

test("代码菜单切换到全屏时仍锁定背景，最后一个弹窗关闭后才恢复滚动", (t) => {
	const locks = new Set();
	const opened = new Set();
	globalThis.document = {
		documentElement: {
			setAttribute: (attr) => locks.add(attr),
			removeAttribute: (attr) => locks.delete(attr),
		},
		querySelector: (selector) => {
			assert.equal(selector, "dialog.article-dialog[open]");
			return opened.values().next().value ?? null;
		},
	};
	t.after(() => { delete globalThis.document; });
	const dialog = () => Object.assign(new EventTarget(), {
		showModal() { opened.add(this); },
	});
	const menu = dialog();
	const viewer = dialog();
	showArticleDialog(menu);
	assert.ok(locks.has("data-article-modal"));
	// The browser queues the close event. The next dialog may already be open.
	opened.delete(menu);
	showArticleDialog(viewer);
	menu.dispatchEvent(new Event("close"));
	assert.ok(locks.has("data-article-modal"));
	opened.delete(viewer);
	viewer.dispatchEvent(new Event("close"));
	assert.equal(locks.size, 0);
});

test("目录处理跨级标题，筛选保留父级且不改折叠偏好", () => {
	const tree = outline([
		{ depth: 0, text: "第一章" },
		{ depth: 2, text: "例子" },
		{ depth: 5, text: "CSS" },
		{ depth: 1, text: "小结" },
		{ depth: 0, text: "第二章" },
	]);
	assert.deepEqual(tree[2].parents, [0, 1]);
	assert.equal(tree[0].branch, true);
	assert.equal(tree[2].branch, false);
	const closed = new Set([0]);
	assert.deepEqual(outlineVisibility(tree, closed, ""), [
		true,
		false,
		false,
		false,
		true,
	]);
	assert.deepEqual(outlineVisibility(tree, closed, " css "), [
		true,
		true,
		true,
		false,
		false,
	]);
	assert.deepEqual([...closed], [0]);
});

test("标题定位只读对数级的布局数据", () => {
	let calls = 0;
	const headings = Array.from({ length: 4096 }, (_, index) => ({
		getBoundingClientRect() {
			calls++;
			return { top: index * 200 };
		},
	}));
	assert.equal(currentHeading(headings, 503270), 2516);
	assert.ok(calls <= 13);
	assert.equal(currentHeading(headings, -10), -1);
	assert.equal(currentHeading([], 90), -1);
});

test("按章节与相对位置恢复阅读，标题失效回退到全文比例", (t) => {
	const rect = (top) => ({
		getBoundingClientRect: () => ({ top, height: 3000, bottom: top + 3000 }),
	});
	let y;
	globalThis.window = {
		innerHeight: 788,
		scrollY: 1500,
		scrollTo: ({ top }) => {
			y = top;
		},
	};
	t.after(() => {
		delete globalThis.window;
	});
	const article = rect(-1062);
	const headings = [
		{ ...rect(-162), id: "章节" },
		{ ...rect(338), id: "小结" },
	];
	const saved = measurePosition(article, headings);
	assert.deepEqual(saved, { heading: "章节", percent: 50, ratio: 0.5 });
	restorePosition(
		article,
		[
			{ ...rect(-162), id: "章节" },
			{ ...rect(538), id: "小结" },
		],
		saved,
	);
	assert.equal(y, 1600);
	restorePosition(article, [], saved);
	assert.equal(y, 1500);
});

test("损坏的阅读记录和非法锚点不会阻塞阅读", (t) => {
	globalThis.localStorage = {
		getItem: () => '{ "percent": 70, "ratio": 99, "heading":"x" }',
	};
	globalThis.document = { getElementById: (id) => id };
	t.after(() => {
		delete globalThis.localStorage;
		delete globalThis.document;
	});
	assert.equal(readPosition("/a/"), null);
	assert.equal(hashTarget("#%xx"), null);
	assert.equal(hashTarget("#%E5%9B%BE"), "图");
});

test("复制与下载保留缩进和多个空行，排除行号、工具标签及未选文本", () => {
	const rows = ["  a", "", "", "b"];
	const code = parse(
		"<code>" +
			rows
				.map(
					(line, i) =>
						'<div class="ec-line' +
						(i < 3 ? " line-picked" : "") +
						'"><div class="gutter">' +
						(i + 1) +
						'</div><div class="code">' +
						line +
						"</div></div>",
				)
				.join("") +
			"</code>",
	);
	assert.equal(blockText(code), rows.join("\n"));
	assert.equal(blockText(code, true), "  a\n\n");
	assert.equal(codeFileName("python", "../例子.py"), "例子.py");
	assert.equal(codeFileName("unknown"), "code.txt");
});

test("歌词支持多重时间戳、双语合并、偏移、空数据和时间查找", async () => {
	const lines = parseLyrics(
		"[ar:测试]\n[00:01.25][00:07.250]第一行\n[00:01.25]译文\n[00:04.5]第二行\n[offset:+250]",
	);
	assert.deepEqual(lines, [
		{ time: 1, text: "第一行\n译文" },
		{ time: 4.25, text: "第二行" },
		{ time: 7, text: "第一行" },
	]);
	assert.equal(activeLine(lines, 0), -1);
	assert.equal(activeLine(lines, 4.25), 1);
	assert.equal(activeLine(lines, 9), 2);
	assert.deepEqual(parseLyrics("无同步歌词"), []);
	assert.deepEqual(await getLyrics("", new AbortController().signal), []);
});
