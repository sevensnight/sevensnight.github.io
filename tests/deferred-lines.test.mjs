import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "node-html-parser";
import { createRenderer } from "rehype-expressive-code";
import { expressiveCodeConfig } from "../src/config/expressiveCodeConfig.ts";
import { codeOptions } from "../src/plugins/markdown-pipeline.mjs";
import { blockText } from "../src/scripts/code-tools.js";
import { parsePosition } from "../src/scripts/reading-position.ts";

const source = Array.from({ length: 42 }, (_, i) =>
	i % 4 === 2 ? "" : i % 4 === 1 ? '    const name = "海边 🌅 <&>";' : "show(" + i + ");",
);
function find(node, name) {
	if (node.tagName === name) return node;
	for (const item of node.children || []) {
		const result = find(item, name);
		if (result) return result;
	}
}
async function render(deferLines = true, meta = "") {
	const { ec } = await createRenderer(codeOptions(expressiveCodeConfig, { deferLines }));
	const result = await ec.render({ code: source.join("\n"), language: "js", meta });
	return find(result.renderedGroupAst, "code").children;
}

test("首屏只渲染预览行，剩余文字和 UTF-16 高亮段可无损还原", async () => {
	const lines = await render();
	const preview = expressiveCodeConfig.collapsible.previewLines;
	assert.equal(lines.length, preview + 1);
	const tail = lines.at(-1);
	assert.equal(tail.properties["data-ec-start"], preview + 1);
	assert.equal(tail.children[0].value, source.slice(preview).join("\n"));
	const [palette, runs] = JSON.parse(tail.properties["data-ec-runs"]);
	assert.ok(palette.length > 2);
	assert.equal(runs.length, source.length - preview);
	for (const [i, row] of runs.entries()) {
		let length = 0;
		for (let j = 1; j < row.length; j += 2) {
			assert.notEqual(palette[row[j]], undefined);
			length += row[j + 1];
		}
		assert.equal(length, source[preview + i].length);
	}
});

test("后台静态预览和自定义标记完整保留高亮行", async () => {
	assert.equal((await render(false)).length, source.length);
	assert.equal((await render(true, "{19}")).length, source.length);
});

test("不展开即可读取折叠区全部原文，不把它带入选中范围", () => {
	const root = parse('<code><div class="ec-line line-picked"><div class="code">first</div></div>' +
		'<div class="ec-tail" aria-hidden="true">\n  second &lt;&amp;\n\nend 🌅</div></code>');
	assert.equal(blockText(root), "first\n\n  second <&\n\nend 🌅");
	assert.equal(blockText(root, true), "first");
});

test("阅读记录兼容旧进度，剔除损坏锚点与非白名单内容", () => {
	const original = { heading: "散步", percent: 32, ratio: 0.24 };
	const point = { index: 2, key: "abc1", y: -2, char: 40 };
	assert.deepEqual(parsePosition(original), original);
	assert.deepEqual(parsePosition({ ...original, point: { ...point, index: -1 }, extra: "skip" }), original);
	assert.deepEqual(JSON.parse(JSON.stringify(parsePosition({ ...original, point: { ...point, secret: 1 } }))),
		{ ...original, point });
	assert.equal(parsePosition({ ...original, percent: 100.1 }), null);
});
