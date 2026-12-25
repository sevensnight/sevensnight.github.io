import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import { ExpressiveCodeEngine } from "@expressive-code/core";
import katex from "katex";
import "katex/dist/contrib/mhchem.mjs";
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
import remarkDirective from "remark-directive";
import remarkMath from "remark-math";

import { pluginCollapsePreview } from "../src/plugins/expressive-code/collapse-preview.ts";
import {
	encodePlantUML,
	injectPlantUMLTheme,
	plantUMLUrl,
} from "../src/plugins/plantuml-encoder.mjs";
import {
	parseMarkdownImageAlt,
	rehypeMarkdownImages,
} from "../src/plugins/rehype-markdown-images.mjs";
import { rehypeProse } from "../src/plugins/rehype-prose.mjs";
import { remarkAutoImageGrid } from "../src/plugins/remark-auto-image-grid.mjs";
import { parseDirectiveNode } from "../src/plugins/remark-directive-rehype.js";
import { remarkEscapeNumericColons } from "../src/plugins/remark-escape-numeric-colons.mjs";
import { remarkFixGithubAdmonitions } from "../src/plugins/remark-fix-github-admonitions.js";
import { remarkPlantuml } from "../src/plugins/remark-plantuml.mjs";
import { remarkWikiLink } from "../src/plugins/remark-wiki-link.mjs";
import {
	readCodeCollapseConfig,
	shouldAutoCollapse,
} from "../src/scripts/code-collapse.js";
import { matchesNoReferrerDomain } from "../src/utils/image-referrer.ts";

describe("Article parameter and inline code layout", () => {
	async function render(markdown) {
		const processor = await createMarkdownProcessor({
			syntaxHighlight: false,
			remarkPlugins: [remarkMath, remarkDirective, remarkEscapeNumericColons, parseDirectiveNode],
			rehypePlugins: [rehypeSlug, rehypeKatex, rehypeProse],
		});
		return (await processor.render(markdown, { frontmatter: {} })).code;
	}

	it("keeps labels, prose and inline names in separate readable rows", async () => {
		const code = await render([
			":::parameters[参数说明]",
			"选择照片的显示方式。",
			"",
			"- `width`：图片宽度。",
			"- `mode`:可选 `fit` 或 `fill`。",
			":::",
		].join("\n"));
		assert.match(code, /class="prose-parameter-title">参数说明/);
		assert.match(code, /<ul class="prose-definitions">/);
		assert.equal(code.match(/role="term"/g)?.length, 2);
		assert.equal(code.match(/role="definition"/g)?.length, 2);
		assert.match(code, /可选 <code>fit<\/code> 或 <code>fill<\/code>/);
		assert.doesNotMatch(code, /data-prose-colon|<可选>|<parameters/);
	});

	it("accepts either position of a bold label separator and preserves list nesting", async () => {
		const code = await render([
			"- **日期：** 选择日期。",
			"- **地点**：选择地点。",
			"  - 这里有 `a`、`b` 和 `c`。",
		].join("\n"));
		assert.equal(code.match(/role="term"/g)?.length, 2);
		assert.equal(code.match(/class="prose-sequence\b/g)?.length, 1);
		assert.equal(code.match(/<li>/g)?.length, 3);
		assert.match(code, /<ul>\s*<li><span class="prose-sequence prose-phrases"/);
	});

	it("restores literal colons without renaming an existing heading or parsing code as directives", async () => {
		const code = await render("## 相册:说明\n\n比例 3:4，来源:URL地址。\n\n`原文:保留`\n\n:mark[重要]");
		assert.match(code, /<h2 id="相册">相册：说明<\/h2>/);
		assert.match(code, /比例 3:4，来源：URL地址。/);
		assert.match(code, /<code class="prose-cjk">原文:保留<\/code>/);
		assert.match(code, /<mark>重要<\/mark>/);
	});

	it("uses a shared column for fields, but keeps steps and prose in reading order", async () => {
		const code = await render([
			"- `width`：图片宽度。",
			"- `height`：图片高度。",
			"",
			"**拍摄准备**：检查相机。",
			"",
			"1. **准备**：打开图片。",
			"2. **完成**：保存图片。",
			"",
			"因为相册包含：`封面` 和一段描述。",
			"",
			"- `size`：输出尺寸。",
			"  - `name`：名称。",
			"- `name`：图片标题。",
		].join("\n"));
		assert.equal(code.match(/class="prose-definitions"/g)?.length, 1);
		assert.match(code, /<ol>\s*<li><span class="prose-definition"/);
		assert.match(code, /<p>因为相册包含：<code class="prose-cjk">封面<\/code>/);
		assert.doesNotMatch(code, /prose-signatures|prose-passages/);
	});

	it("lets long signatures and long explanations use the full line", async () => {
		const code = await render([
			"- `crop(image, width, height)`：裁剪。",
			"- `fit(image, width)`：缩放。",
			"",
			"### 具体步骤",
			"",
			"- **准备**：" + "检查所有图片的尺寸与方向。".repeat(6),
			"- **保存**：另存副本。",
		].join("\n"));
		assert.match(code, /<ul class="prose-signatures">/);
		assert.match(code, /<ul class="prose-passages">/);
		assert.doesNotMatch(code, /prose-definitions/);
	});

	it("differentiates coordinates, names and expressions without changing the source text", async () => {
		const code = await render([
			"把 `x` 从 `(x, y)` 移到 `(x', y')`，重复 `MOVE` 与 `MOVE`。",
			"",
			"选取 `w` 和 `h`<small>（检查 `w > 0` 和 `h > 0`）</small>",
			"",
			"[`index`](https://example.org) 和 `a`、`b`。",
		].join("\n"));
		assert.equal(code.match(/class="prose-coordinate"/g)?.length, 2);
		assert.match(code, /<code class="prose-symbol">x<\/code>/);
		assert.match(code, /<code class="prose-repeated">MOVE<\/code>/);
		assert.equal(code.match(/class="prose-expression"/g)?.length, 2);
		assert.match(code, /<small>（检查 <code class="prose-expression">/);
		assert.match(code, /<a [^>]+><code>index<\/code><\/a>/);
		assert.equal(code.match(/class="prose-sequence"/g)?.length, 2);
	});

	it("indents flowing paragraphs without moving snippets, captions or list text", async () => {
		const story = "这段正文讲述的是一次去海边的旅行，午后的树林很安静，到了傍晚，大家才一起沿着海岸线往回走。";
		const code = await render([
			story, "", "一段简短的说明。", "",
			"**相册说明**", "", "> " + story, "", "- " + story, "- 另一张照片。", "",
			"![封面](cover.png)", "", ":::parameters[图片设置]", story, ":::",
		].join("\n"));
		assert.equal(code.match(/class="prose-indent"/g)?.length, 1);
		assert.match(code, /<p class="prose-lead"><strong>相册说明<\/strong><\/p>/);
		assert.match(code, /<p>一段简短的说明。<\/p>/);
		assert.equal(code.replace(/<[^>]+>/g, "").split(story).length - 1, 4);
	});

	it("keeps punctuation and document text stable around emphasis and short units", async () => {
		const line = "注意：所有页面使用相同的字体和配色，插入图片后可以回到预览窗口检查效果。";
		const code = await render([
			line, "", "将 `pnpm check` 与 `assets/desktop/banner.webp` 放在原句。",
			"", "这是一个`中文标签`。", "", "[`保持链接`](https://example.org/)",
			"", "示例://example.org/", "", "## 注意：标题",
		].join("\n"));
		assert.match(code, /<span class="prose-label">注意<\/span>：/);
		assert.match(code, /class="prose-end"/);
		assert.equal(code.match(/class="prose-label"/g)?.length, 1);
		assert.ok(code.replace(/<[^>]+>/g, "").startsWith(line));
		assert.match(code, /class="prose-unit">pnpm check<\/code>/);
		assert.match(code, /class="prose-path">assets\/desktop\/banner.webp<\/code>/);
		assert.match(code, /class="prose-cjk">中文标签<\/code>/);
		assert.match(code, /<code>保持链接<\/code>/);
	});

	it("spaces mixed code only on touching edges and keeps KaTeX intact", async () => {
		const code = await render([
			"先看`target_width`的值。", "",
			"按 $r = w/h$ 调整`target_width`，再调用 `resize()`。", "",
			"**`target_width`为零**，就返回。", "",
			"图宽 $w$`width`$w$ 已经给出。", "",
			"保持 `other` 独立。",
		].join("\n"));
		assert.equal(code.match(/class="prose-mixed"/g)?.length, 2);
		assert.match(code, /先看<code class="prose-notation prose-gap-start prose-gap-end">target_width<\/code>的值/);
		assert.match(code, /调整<span class="prose-tail"><code class="prose-notation prose-gap-start">target_width<\/code>，<\/span>/);
		assert.match(code, /调用 <span class="prose-tail"><code class="prose-notation">resize\(\)<\/code>。<\/span>/);
		assert.match(code, /<strong><code class="prose-notation prose-gap-end">target_width<\/code>为零<\/strong>/);
		assert.match(code, /<code class="prose-notation prose-gap-start prose-gap-end">width<\/code>/);
		assert.match(code, /保持 <code>other<\/code>/);
		assert.match(code, /<annotation encoding="application\/x-tex">r = w\/h<\/annotation>/);
		assert.equal(code.match(/class="katex"/g)?.length, 1);
		assert.equal(code.match(/<var [^>]*>w<\/var>/g)?.length, 2);
	});

	it("keeps punctuation next to inline math, outside the formula and copied code", async () => {
		const code = await render("图宽 $w_0$ ，输入 `width`。");
		assert.equal(code.match(/class="prose-tail"/g)?.length, 2);
		assert.match(code, /<span class="prose-tail"><span class="katex">/);
		assert.match(code, /<\/span> ，<\/span>输入 /);
		assert.match(code, /<annotation encoding="application\/x-tex">w_0<\/annotation>/);
		assert.match(code, />width<\/code>。<\/span><\/p>$/);
	});

	it("reads standalone values as prose and uses a variable only for an unlabelled letter", async () => {
		const html = await render(
			"第 $03$ 页有 $12$ 张照片。字母 $A$，分组 $\\text{B2}$，图宽 $w$，放大 $1.25$ 倍。",
		);
		assert.doesNotMatch(html, /katex|<math|<annotation/);
		assert.equal(html.match(/data-prose-tex=/g)?.length, 6);
		assert.match(html, /<span data-prose-tex="A">A<\/span>/);
		assert.match(html, /<var [^>]*>w<\/var>/);
		assert.equal(html.replace(/<[^>]+>/g, ""), "第 03 页有 12 张照片。字母 A，分组 B2，图宽 w，放大 1.25 倍。");
	});

	it("keeps explicit code and genuine expressions intact, including words within formulas", async () => {
		const html = await render([
			"相册 $\\text{Album}$ 的字段 $\\text{cover\\_size}$ 和 `$12$`。", "",
			"计算 $w/h$、$x^2$、$x_0$、$xy$、$\\alpha$ 和 $\\text{A} + \\text{B}$。", "",
			"$7$", "", "$$", "12", "$$", "", "```text", "$4$", "```",
		].join("\n"));
		assert.equal(html.match(/data-prose-tex=/g)?.length, 2);
		assert.match(html, />Album<\/span>/);
		assert.match(html, /<code [^>]*prose-notation[^>]*>cover_size<\/code>/);
		assert.match(html, /<code[^>]*>\$12\$<\/code>/);
		assert.match(html, /<pre><code[^>]*>\$4\$/);
		assert.match(html, /class="prose-equation"><span class="katex"/);
		assert.match(html, /class="katex-display"/);
		assert.equal(html.match(/class="katex"/g)?.length, 8);
	});

	it("requires an exact code name before treating adjacent letters as an identifier", async () => {
		const html = await render([
			"字段 $width$ 和 $size$，其余 $xy$、$abc$ 与 $wide$。", "",
			"另有 `size`。", "",
			"```text", "width = 10", "wide_screen = true", "xy = 9", "ABC", "```",
		].join("\n"));
		assert.match(html, /<code data-prose-tex="width"[^>]*>width<\/code>/);
		assert.match(html, /<code data-prose-tex="size"[^>]*>size<\/code>/);
		assert.equal(html.match(/class="katex"/g)?.length, 3);
		const separate = await render("独立文章中 $width$ 保留原格式。");
		assert.match(separate, /class="katex"/);
	});

	it("keeps a series of labels upright and separates it from neighbouring variables", async () => {
		const html = await render(
			"字母 $A$、$B$ 和 $C$，标题 $图像$，标签 $\\text{相册}$。图宽 $w$ 和图高 $h$。",
		);
		assert.doesNotMatch(html, /katex|<math/);
		assert.equal(html.match(/<var /g)?.length, 2);
		assert.equal(html.match(/<span data-prose-tex=/g)?.length, 5);
		assert.match(html, /<span data-prose-tex="C">C<\/span>/);
		assert.match(html, />图像<\/span>/);
	});

	it("keeps source syntax for table export and leaves headings and links intact", async () => {
		const html = await render([
			"## 相册 $A$", "", "[相册 $12$](./photos/)", "",
			"| $w$ | 尺寸 |", "| --- | --- |", "| $12$ | $w/h$ |",
		].join("\n"));
		assert.equal(html.match(/class="katex"/g)?.length, 3);
		assert.match(html, /<th><var data-prose-tex="w"[^>]*>w<\/var><\/th>/);
		assert.match(html, /<td><span data-prose-tex="12">12<\/span><\/td>/);
	});

	it("keeps the indentation of formula-heavy list items when grouping punctuation", async () => {
		const code = await render(
			"- 在相册中查看照片的原始尺寸和目标尺寸，再比对缩略图的整体比例以及导出画面的实际边界。检查 `size` 以及 $w$、$h$、$x$、$y$。",
		);
		assert.match(code, /<ul class="prose-flow">/);
		assert.match(code, /<li class="prose-mixed">/);
		assert.equal(code.match(/class="prose-tail"/g)?.length, 4);
		assert.doesNotMatch(code, /prose-indent/);
	});

	it("groups neighboring lines without styling sublists, fields, links or blocks", async () => {
		const code = await render([
			"- 先调用`read()`。", "- 宽 $w$，使用 `width`。", "- 执行`fit(w, h)`。",
			"  - 使用 `other`。", "- `中文提示`", "",
			"## 选项", "", "- `width`：图片宽度。", "- `height`：图片高度。", "",
			"[`width`](./photo/) 和 $w$。", "",
			"```text", "width", "```", "",
			"这里有 `width`、`height` 和 `size`。",
		].join("\n"));
		assert.equal(code.match(/prose-notation/g)?.length, 3);
		assert.match(code, /prose-notation prose-gap-start">read\(\)<\/code>/);
		assert.match(code, /prose-unit prose-notation prose-gap-start">fit\(w, h\)<\/code>/);
		assert.match(code, /使用 <code>other<\/code>/);
		assert.match(code, /<code class="prose-cjk">中文提示<\/code>/);
		assert.match(code, /prose-definitions/);
		assert.match(code, /<a [^>]+><code>width<\/code><\/a>/);
		assert.match(code, /<pre><code[^>]*>width/);
		assert.match(code, /prose-sequence/);
		const separate = await render("使用 `width`。");
		assert.equal(separate, "<p>使用 <code>width</code>。</p>");
	});

	it("keeps standalone math inline and preserves the original formula and anchors", () => {
		const formula = () => ({
			type: "element", tagName: "span", properties: { className: ["katex"] },
			children: [{ type: "text", value: "a + b" }],
		});
		const para = (...children) => ({
			type: "element", tagName: "p", properties: {}, children,
		});
		const alone = formula();
		const first = para(alone);
		const second = para({ type: "text", value: "正文中的公式 " }, formula());
		const tree = { type: "root", children: [first, second] };
		rehypeProse()(tree);
		assert.deepEqual(first.properties.className, ["prose-equation"]);
		assert.equal(first.children[0], alone);
		assert.deepEqual(alone.properties.className, ["katex"]);
		assert.equal(second.properties.className, undefined);
	});

	it("lets isolated notes and connected prose read as paragraphs without losing list anchors", async () => {
		const html = await render([
			"- 单独的一段说明。",
			"",
			"## 拍摄思路",
			"",
			"- 临近傍晚，海岸线的光线柔和了许多。",
			"- 于是我们沿着海边一直走到灯塔附近。",
			"  - 长焦镜头",
			"  - 广角镜头",
			"",
			"## 后记",
			"",
			"- 回到家已经是深夜了。",
			"- 最后只挑了几张照片放进相册。",
		].join("\n"));
		assert.equal(html.match(/<ul class="prose-flow">/g)?.length, 3);
		assert.equal(html.match(/<li>/g)?.length, 7);
		assert.match(html, /<ul>\s*<li>长焦镜头<\/li>\s*<li>广角镜头<\/li>/);
		assert.match(html, /<h2 id="拍摄思路">拍摄思路<\/h2>/);
	});

	it("preserves real choices, link groups, introduced lists, steps and quoted notes", async () => {
		const html = await render([
			"## 思路", "",
			"- 红色", "- 蓝色", "",
			"可以选择以下地点：", "",
			"- 走到山脚拍日出前的雾气。", "- 随后走到海边拍日落时的波浪。", "",
			"## 相册介绍", "",
			"- [首页的长篇文章介绍](./home/)", "- [相册中的其他照片](./photos/)", "",
			"> - 来自原文的引述。", "",
			"1. 展开相册。", "2. 选择照片。", "",
			"## 选项", "",
			"- `size`：输出宽度。", "- `name`：文件名称。",
		].join("\n"));
		assert.doesNotMatch(html, /prose-flow/);
		assert.match(html, /<ul class="prose-definitions">/);
		assert.match(html, /<ol>\s*<li>展开相册。<\/li>/);
	});

	it("indents a standalone narrative but keeps parent labels and field groups flush", async () => {
		const story = "我们在山下等到了第一缕阳光，远处的山脊慢慢亮了起来，连昨日刚下过的雪也被染成了淡淡的粉色。";
		const html = await render([
			"- " + story, "",
			"## 旅途思路", "",
			"- " + story, "  - 山下", "  - 山顶", "",
			"## 拍摄思路", "",
			"- 晨间：到观景台拍第一缕晨光。", "- 傍晚：回到湖边等最后一班船。",
		].join("\n"));
		assert.equal(html.match(/class="prose-flow"/g)?.length, 2);
		assert.equal(html.match(/class="prose-indent"/g)?.length, 1);
		assert.match(html, /<ul>\s*<li>山下<\/li>\s*<li>山顶/);
		assert.match(html, /<ul>\s*<li>晨间：/);
	});

	it("leaves task lists, their checkboxes and custom list classes intact", () => {
		const lists = ["contains-task-list", "custom-list"].map((name) => ({
			type: "element",
			tagName: "ul",
			properties: { className: [name] },
			children: [{
				type: "element", tagName: "li", properties: {},
				children: [{ type: "element", tagName: "input", properties: { type: "checkbox" }, children: [] }],
			}],
		}));
		const original = structuredClone(lists);
		rehypeProse()({ type: "root", children: lists });
		assert.deepEqual(lists, original);
	});

	it("isolates a long math base without rewriting its accessible or visual nodes", () => {
		const visual = (name, ...children) => ({
			type: "element",
			tagName: "span",
			properties: { className: [name] },
			children,
		});
		const formula = (...values) =>
			visual(
				"katex",
				visual("katex-mathml"),
				visual(
					"katex-html",
					...values.map((value) => visual("base", { type: "text", value })),
				),
			);
		const normal = formula("1234567", "1234567");
		const wide = formula("123456789012345");
		const initial = structuredClone(wide);
		const paragraph = {
			type: "element",
			tagName: "p",
			properties: { id: "example" },
			children: [normal, { type: "text", value: " 和 " }, wide],
		};
		rehypeProse()({ type: "root", children: [paragraph] });
		assert.equal(paragraph.properties.id, "example");
		assert.equal(paragraph.children[0], normal);
		assert.deepEqual(paragraph.children[2].properties.className, ["prose-math-run"]);
		assert.equal(paragraph.children[2].children[0], wide);
		assert.deepEqual(wide, initial);
	});

	it("leaves tables, ordinary terms, code examples, URLs and unrelated lists alone", async () => {
		const code = await render([
			"两个词 `a` 和 `b`。",
			"",
			"`https`://example.org",
			"",
			"- `a`",
			"- `b`",
			"- `c`",
			"",
			"| 说明 |",
			"| --- |",
			"| `a` `b` `c` |",
			"",
			"```text",
			"参数说明:原样保留 `a` `b` `c`",
			"```",
		].join("\n"));
		assert.doesNotMatch(code, /class="prose-/);
		assert.match(code, /<table>/);
		assert.match(code, /参数说明:原样保留/);
	});
});

describe("KaTeX mhchem integration", () => {
	it("uses one KaTeX version and renders chemical equations", () => {
		const require = createRequire(import.meta.url);
		const rehypeRequire = createRequire(require.resolve("rehype-katex"));
		assert.equal(rehypeRequire.resolve("katex"), require.resolve("katex"));

		const source = `${String.fromCharCode(92)}ce{H2O + CO2 -> H2CO3}`;
		const html = katex.renderToString(source, { throwOnError: true });
		assert.doesNotMatch(html, /#cc0000/);
		assert.match(html, /x-arrow|mathvariant="normal"/);
	});
});

describe("Automatic code block collapse", () => {
	it("reserves the configured preview height only for initially collapsed blocks", async () => {
		const render = async (lines, overrides = {}) => {
			const engine = new ExpressiveCodeEngine({
				plugins: [pluginCollapsePreview({
					enable: true,
					lineThreshold: 20,
					previewLines: 8,
					defaultCollapsed: true,
					...overrides,
				})],
			});
			const { renderedGroupAst } = await engine.render({
				code: Array(lines).fill("example").join("\n"),
				language: "text",
			});
			return renderedGroupAst.properties;
		};
		const preview = await render(20);
		assert.equal(preview["data-code-line-count"], 20);
		assert.equal(preview["data-collapse-preview"], "");
		assert.match(preview.style, /--code-collapse-preview-lines:8/);
		for (const visible of [
			await render(19),
			await render(20, { enable: false }),
			await render(20, { defaultCollapsed: false }),
		]) {
			assert.equal(visible["data-collapse-preview"], undefined);
		}
	});

	it("reads validated settings and only collapses blocks at the threshold", () => {
		const config = readCodeCollapseConfig({
			dataset: {
				codeCollapseEnabled: "true",
				codeCollapseLineThreshold: "20",
				codeCollapsePreviewLines: "10",
				codeCollapseDefaultCollapsed: "true",
			},
		});
		assert.equal(shouldAutoCollapse(19, config), false);
		assert.equal(shouldAutoCollapse(20, config), true);
		assert.equal(config.previewLines, 10);
		assert.equal(config.defaultCollapsed, true);
	});
});

describe("PlantUML markdown pipeline", () => {
	it("encodes source and injects a theme after @startuml", () => {
		const source = "@startuml\nAlice -> Bob\n@enduml";
		const themed = injectPlantUMLTheme(source, "cyborg");
		assert.match(themed, /^@startuml\n!theme cyborg\n/);
		const encoded = encodePlantUML(themed);
		assert.match(encoded, /^[0-9A-Za-z_-]+$/);
		assert.equal(
			plantUMLUrl("https://plantuml.example/", encoded),
			`https://plantuml.example/svg/${encoded}`,
		);
	});

	it("converts plantuml fences to diagram source nodes", () => {
		const tree = {
			type: "root",
			children: [
				{ type: "code", lang: "plantuml", value: "@startuml\nA -> B\n@enduml" },
			],
		};
		remarkPlantuml({
			server: "https://plantuml.example",
			darkTheme: "cyborg",
		})(tree);
		assert.equal(tree.children[0].type, "plantuml");
		assert.match(
			tree.children[0].data.hProperties.dataPlantumlLight,
			/^https:\/\/plantuml\.example\/svg\//,
		);
	});
});

describe("Markdown AST enhancements", () => {
	it("enhances Markdown images without discarding existing attributes", () => {
		const image = {
			type: "element",
			tagName: "img",
			properties: {
				src: "https://img.example.com/photo.webp",
				srcSet: "/small.webp 480w, /large.webp 960w",
				alt: "A useful description w-75%",
				title: "Visible caption",
				width: 960,
				height: 540,
				className: ["existing-image"],
				style: "border-radius: 1rem",
				dataCredit: "Author",
			},
			children: [],
		};
		const tree = {
			type: "root",
			children: [
				{ type: "element", tagName: "p", properties: {}, children: [image] },
			],
		};

		rehypeMarkdownImages({ noReferrerDomains: ["*.example.com"] })(tree);

		const figure = tree.children[0];
		assert.equal(figure.tagName, "figure");
		assert.deepEqual(figure.properties.className, ["markdown-image-figure"]);
		assert.equal(figure.children[0], image);
		assert.equal(image.properties.alt, "A useful description");
		assert.equal(image.properties.loading, "lazy");
		assert.equal(image.properties.decoding, "async");
		assert.equal(image.properties.referrerPolicy, "no-referrer");
		assert.equal(image.properties.width, 960);
		assert.equal(image.properties.height, 540);
		assert.match(image.properties.style, /border-radius: 1rem/);
		assert.match(image.properties.style, /width: 75%/);
		assert.equal(figure.children[1].children[0].value, "Visible caption");
	});

	it("uses alt text independently and leaves invalid width tokens untouched", () => {
		assert.deepEqual(parseMarkdownImageAlt("Diagram"), {
			alt: "Diagram",
			width: undefined,
		});
		assert.deepEqual(parseMarkdownImageAlt("Diagram w-101%"), {
			alt: "Diagram w-101%",
			width: undefined,
		});
		assert.deepEqual(parseMarkdownImageAlt("Diagram w-0%"), {
			alt: "Diagram w-0%",
			width: undefined,
		});
	});

	it("applies no-referrer rules to raw HTML but skips structural wrapping", () => {
		const tree = {
			type: "root",
			children: [
				{
					type: "raw",
					value:
						'<div class="image-grid"><img src="https://i.example.com/a.png" alt="Grid w-50%" data-credit="A"></div>',
				},
				{
					type: "raw",
					value:
						'<img src="https://cdn.example.net/b.png" alt="Raw" title="Raw caption">',
				},
			],
		};

		rehypeMarkdownImages({ noReferrerDomains: ["*.example.com"] })(tree);

		const gridImage = tree.children[0].children[0];
		assert.equal(gridImage.tagName, "img");
		assert.equal(gridImage.properties.alt, "Grid w-50%");
		assert.equal(gridImage.properties.referrerPolicy, "no-referrer");
		assert.equal(tree.children[1].tagName, "figure");
		assert.equal(tree.children[1].children[0].properties.alt, "Raw");
	});

	it("honors data-no-enhance and existing figure boundaries", () => {
		const makeImage = (alt) => ({
			type: "element",
			tagName: "img",
			properties: { src: "/image.webp", alt, title: "No duplicate caption" },
			children: [],
		});
		const protectedImage = makeImage("Protected w-40%");
		const figureImage = makeImage("Figure w-50%");
		const tree = {
			type: "root",
			children: [
				{
					type: "element",
					tagName: "div",
					properties: { dataNoEnhance: true },
					children: [protectedImage],
				},
				{
					type: "element",
					tagName: "figure",
					properties: {},
					children: [figureImage],
				},
			],
		};

		rehypeMarkdownImages()(tree);

		assert.equal(tree.children[0].children[0], protectedImage);
		assert.equal(protectedImage.properties.alt, "Protected w-40%");
		assert.equal(tree.children[1].children[0], figureImage);
		assert.equal(figureImage.properties.alt, "Figure w-50%");
		assert.equal(tree.children[1].children.length, 1);
	});

	it("matches only valid HTTP image host patterns", () => {
		assert.equal(
			matchesNoReferrerDomain("https://i.hdslb.com/a.webp", ["*.hdslb.com"]),
			true,
		);
		assert.equal(
			matchesNoReferrerDomain("https://hdslb.com/a.webp", ["*.hdslb.com"]),
			false,
		);
		assert.equal(matchesNoReferrerDomain("/local.webp", ["*"]), false);
	});

	it("groups consecutive standalone images", () => {
		const image = (url) => ({
			type: "paragraph",
			children: [{ type: "image", url, alt: "" }],
		});
		const tree = {
			type: "root",
			children: [
				image("/a.png"),
				image("/b.png"),
				{ type: "paragraph", children: [] },
			],
		};
		remarkAutoImageGrid({ minImages: 2, maxColumns: 4 })(tree);
		assert.equal(tree.children[0].type, "containerDirective");
		assert.equal(tree.children[0].name, "grid");
		assert.equal(tree.children[0].attributes.columns, "2");
		assert.equal(tree.children[0].children.length, 2);
	});

	it("groups adjacent image lines parsed into one paragraph", () => {
		const tree = {
			type: "root",
			children: [
				{
					type: "paragraph",
					children: [
						{ type: "image", url: "/a.png", alt: "" },
						{ type: "text", value: "\n" },
						{ type: "image", url: "/b.png", alt: "" },
					],
				},
			],
		};
		remarkAutoImageGrid({ minImages: 2, maxColumns: 4 })(tree);
		assert.equal(tree.children[0].name, "grid");
		assert.equal(tree.children[0].attributes.columns, "2");
	});

	it("supports extended GitHub/Obsidian callout aliases and titles", () => {
		const tree = {
			type: "root",
			children: [
				{
					type: "blockquote",
					children: [
						{
							type: "paragraph",
							children: [
								{ type: "text", value: "[!BUG] Known issue\nDetails" },
							],
						},
					],
				},
			],
		};
		remarkFixGithubAdmonitions()(tree);
		assert.equal(tree.children[0].type, "containerDirective");
		assert.equal(tree.children[0].name, "caution");
		assert.equal(tree.children[0].attributes.title, "Known issue");
	});

	it("turns standalone wiki links into covered cards and inline links", async () => {
		const tree = {
			type: "root",
			children: [
				{
					type: "paragraph",
					children: [{ type: "text", value: "[[guide]]" }],
				},
				{
					type: "paragraph",
					children: [
						{
							type: "text",
							value: "See [[guide|the guide]].",
						},
					],
				},
			],
		};
		const postsDir = fileURLToPath(new URL("./fixtures/", import.meta.url));
		await remarkWikiLink({ postsDir })(tree, {
			path: fileURLToPath(new URL("./fixtures/content-pipeline-fixture.mdx", import.meta.url)),
		});
		assert.equal(tree.children[0].data.hName, "a");
		assert.match(tree.children[0].data.hProperties.class, /card-wiki-link/);
		assert.equal(tree.children[0].children[0].data.hName, "span");
		assert.equal(
			tree.children[0].children[0].children[0].url,
			"./guide/cover.svg",
		);
		assert.equal(
			tree.children[0].children[0].data.hProperties.dataNoEnhance,
			true,
		);
		assert.equal(tree.children[1].children[1].type, "link");
		assert.equal(tree.children[1].children[1].children[0].value, "the guide");
	});
});
