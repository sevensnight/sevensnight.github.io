import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import rehypeKatex from "rehype-katex";
import remarkDirective from "remark-directive";
import remarkMath from "remark-math";

import { codeNoteEdit } from "../scripts/admin/code-note-edit.js";
import { rehypeProse } from "../src/plugins/rehype-prose.mjs";
import { remarkCodeNotes } from "../src/plugins/remark-code-notes.mjs";
import { parseDirectiveNode } from "../src/plugins/remark-directive-rehype.js";

const source = "~~~python\nw = 960\n\nh = w * 3 / 4\nprint(h)\n~~~";
const notes = (rows) => "\n\n:::code-notes\n" + rows + "\n:::";
const processor = await createMarkdownProcessor({
	syntaxHighlight: false,
	remarkPlugins: [
		remarkMath,
		remarkDirective,
		parseDirectiveNode,
		remarkCodeNotes,
	],
	rehypePlugins: [rehypeKatex, rehypeProse],
});
const render = async (value) =>
	(await processor.render(value, { frontmatter: {} })).code;

describe("code notes in Markdown", () => {
	it("preserves literal code and real Markdown, math, links and blank source lines", async () => {
		const html = await render(
			source +
				notes(
					"- 1：**宽度**为 `960`。\n- 3-4: 按 $h=3w/4$ 计算[高度](#height)。",
				),
		);
		assert.ok(html.startsWith(await render(source)));
		assert.match(html, /<aside class="code-notes"/);
		assert.match(html, /data-note-start="3" data-note-end="4"/);
		assert.match(html, /第 3–4 行/);
		assert.match(html, /<strong>宽度<\/strong>/);
		assert.match(html, /<code>960<\/code>/);
		assert.match(html, /class="katex"/);
		assert.match(html, /href="#height"/);
		assert.doesNotMatch(html, /<button|:::code-notes/);
	});
	it("does not treat examples in code or ordinary lists as annotations", async () => {
		const html = await render(
			"~~~~text\n" + source + notes("- 1：原文") + "\n~~~~\n\n- 1：正文",
		);
		assert.doesNotMatch(html, /<aside/);
		assert.match(html, /:::code-notes/);
	});
	it("preserves every explanation on syntax errors, without guessing lines", async () => {
		for (const bad of ["0", "3-2", "5", "3-6", "1", "abc"]) {
			const html = await render(
				source + notes("- 1：第一条\n- " + bad + "：另一条"),
			);
			assert.match(html, /code-notes-warning/);
			assert.match(html, /第一条/);
			assert.match(html, /另一条/);
			assert.doesNotMatch(html, /data-note-start/);
		}
		const orphan = await render(source + "\n\n说明" + notes("- 2：正文"));
		assert.match(orphan, /code-notes-warning/);
		assert.match(orphan, /正文/);
	});
	it("accepts tight colons and numbers notes in source order", async () => {
		const html = await render(
			source + notes("- 4:print the result\n- 1:设置宽度。"),
		);
		assert.match(html, /第 1 行.*设置宽度。.*第 4 行.*print the result/s);
	});
	it("keeps different code blocks separate", async () => {
		const html = await render(
			[source + notes("- 2：空行"), source + notes("- 3：计算")].join("\n\n"),
		);
		assert.equal(html.match(/class="code-notes"/g)?.length, 2);
		assert.match(html, /第 2 行/);
		assert.match(html, /第 3 行/);
	});
});

describe("code notes in the editor", () => {
	const apply = (value, edit) =>
		value.slice(0, edit.at) + edit.insert + value.slice(edit.at);
	it("inserts below the fence, preserving selected code, line boundaries and following prose", () => {
		const value = "📷\n\n" + source + "\n\n下一段";
		const edit = codeNoteEdit(
			value,
			value.indexOf("h ="),
			value.indexOf("print"),
		);
		const result = apply(value, edit);
		assert.ok(result.includes(source));
		assert.ok(result.endsWith("下一段"));
		assert.match(result, /- 3：在这里写旁注/);
		assert.equal(result.slice(edit.from, edit.to), "在这里写旁注");
	});
	it("extends an adjacent directive without duplicating it and selects an existing note", () => {
		const value = source + notes("- 1：原说明");
		const pos = value.indexOf("w =");
		const existing = codeNoteEdit(value, pos, pos);
		assert.equal(existing.insert, undefined);
		assert.equal(value.slice(existing.from, existing.to), "原说明");
		const result = apply(
			value,
			codeNoteEdit(value, value.indexOf("h ="), value.indexOf("print") + 3),
		);
		assert.equal(result.match(/:::code-notes/g)?.length, 1);
		assert.match(result, /- 1：原说明\n- 3-4：在这里写旁注\n:::/);
	});
	it("does not modify prose, diagrams, unfinished fences, or selections crossing a fence", () => {
		for (const value of [
			"正文",
			"~~~python\n正文",
			"~~~mermaid\n正文\n~~~",
			"~~~\n正文\n~~~\n\n:::code-notes\n- 1：缺少结束标记",
		]) {
			const pos = value.indexOf("正文");
			assert.equal(codeNoteEdit(value, pos, pos), undefined);
		}
		assert.equal(codeNoteEdit(source, 12, source.length), undefined);
	});
	it("supports backticks, longer fences, and a working empty-editor example", async () => {
		const value = ["````md", "```", "示例", "```", "````"].join("\n");
		const pos = value.indexOf("示例");
		assert.match(codeNoteEdit(value, pos, pos).insert, /- 2：/);
		const starter = codeNoteEdit("", 0, 0);
		assert.match(await render(starter.insert), /data-note-end="3"/);
	});
});
