import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import rehypeExpressiveCode, { createRenderer } from "rehype-expressive-code";
import sanitize from "sanitize-html";
import { SKIP, visit } from "unist-util-visit";
import { expressiveCodeConfig } from "../../src/config/expressiveCodeConfig.ts";
import { markdownConfig } from "../../src/config/markdownConfig.ts";
import { permalinkConfig } from "../../src/config/permalinkConfig.ts";
import { siteConfig } from "../../src/config/siteConfig.ts";
import { codeOptions, markdownOptions } from "../../src/plugins/markdown-pipeline.mjs";
import { ensure } from "./files.mjs";

// Read the Markdown syntax tree before prose cleanup so a plain number in
// math delimiters remains detectable. Skip code samples and authored widgets.
function inspectProse() {
	return (tree, file) => {
		const issues = file.data.astro?.frontmatter?.layoutIssues;
		if (!Array.isArray(issues)) return;
		const flag = (node, kind) => {
			if (node.position) issues.push({ kind, offset: node.position.start.offset });
		};
		visit(tree, node => {
			if (node.type === "containerDirective" && ["code-notes", "parameters"].includes(node.name)) return SKIP;
			if (node.type === "list" && !node.ordered && node.children.length >= 5 &&
				node.children.every(item => item.checked == null) &&
				node.children.filter(item => item.children.length === 1).length >= 4)
				flag(node, "bullets");
			if (node.type === "math" && simpleText(node.value)) flag(node, "notation");
			if (node.type !== "paragraph") return;
			const codes = [], maths = [];
			let words = "";
			visit(node, part => {
				if (part.type === "inlineCode") codes.push(part);
				if (part.type === "inlineMath") maths.push(part);
				if (part.type === "text") words += part.value;
			});
			const plain = maths.filter(part => simpleText(part.value));
			if (plain.length && (plain.length > 1 || !maths.some(part => !simpleText(part.value))))
				flag(plain[0], "notation");
			if (maths.length && codes.length && (plain.length || maths.length + codes.length >= 4))
				flag(node, "mixed");
			if (codes.length >= 3 && /参数|选项|字段|默认值|属性说明/.test(words) && words.length >= 18)
				flag(node, "parameters");
			else if (codes.length >= 5 && words.length < codes.length * 18)
				flag(node, "dense");
		});
	};
}

function simpleText(value) {
	const text = value.trim();
	return /^(?:[a-zA-Z]|\d+(?:\.\d+)?|[\p{Script=Han}]{1,32}|\\(?:text|mathrm)\{[\p{L}\p{N} ]{1,48}\})$/u.test(text);
}

// Capture positions before KaTeX, image grids and code renderers replace nodes.
// Attribute values are UTF-16 offsets, like textarea.selectionStart.
function positions() {
	return (tree, file) => {
		file.data.starts = [];
		file.data.equations = [];
		if (file.data.astro?.frontmatter?.layoutIssues) {
			// Raw HTML skips the element visitor. Mark only its opening block,
			// before the same sanitizer that strips scripts and unsafe styles.
			visit(tree, "raw", node => {
				const start = node.position?.start?.offset;
				if (start == null) return;
				node.value = node.value.replace(/^(\s*<(?:p|div|h[1-6]|li|img|table|blockquote))(?=[\s>])/i,
					(_match, tag) => tag + ' data-source-offset="' + start + '"');
			});
		}
		visit(tree, "element", node => {
			const start = node.position?.start?.offset;
			if (start == null) return;
			if (node.tagName === "pre") {
				if (node.children[0]?.properties?.className?.includes("math-display")) file.data.equations.push(start);
				else file.data.starts.push(start);
			}
			if (/^(?:h[1-6]|p|ul|ol|li|blockquote|table|tr|img|pre|hr)$/.test(node.tagName))
				node.properties.dataSourceOffset = start;
		});
	};
}
function staticMarkup() {
	return (tree, file) => {
		let block = 0, equation = 0;
		visit(tree, "element", node => {
			const props = node.properties;
			if (props.className?.includes("katex-display"))
				props.dataSourceOffset = file.data.equations[equation++];
			if (props.className?.includes("expressive-code"))
				props.dataSourceOffset = file.data.starts[block++];
			if (node.tagName === "img") {
				const src = String(props.src ?? "");
				if (/^(?:[a-z]+:|\/\/)/i.test(src)) {
					node.tagName = "span";
					node.properties = { className: ["offline-image"] };
					node.children = [{ type: "text", value: "外部图片 · " + (props.alt || "预览时不联网") }];
				} else {
					props.dataImage = src;
					delete props.src;
					delete props.srcset;
				}
			}
		});
	};
}
const length = /^-?(?:\d*\.)?\d+(?:em|rem|px|%)?$/;
const allowedStyles = Object.fromEntries(
	"height width max-width min-width vertical-align top left margin-left margin-right margin-top padding-left border-bottom-width border-top-width font-size --image-grid-columns --ecMaxLine"
		.split(" ")
		.map(key => [key, [length]]),
);
const color = [/^#[a-f\d]{3,8}$/i, /^(?:transparent|currentcolor|[a-z]{1,20})$/i];
Object.assign(allowedStyles, {
	color,
	"--0": color,
	"--1": color,
	"background-color": color,
	position: [/^relative$/],
	"font-style": [/^italic$/],
	"font-weight": [/^bold$/],
	"--image-grid-aspect-ratio": [/^[\d.]+ *\/ *[\d.]+$/],
	"--image-grid-fit": [/^(cover|contain)$/],
});
function clean(html) {
	return sanitize(html, {
		allowedTags: [
			...sanitize.defaults.allowedTags,
			"img",
			"details",
			"summary",
			"mark",
			"del",
			"svg",
			"path",
			"line",
			..."math semantics annotation mrow mn mo mi mtext mspace mfrac msup msub msubsup msqrt mroot munder mover munderover mtable mtr mtd mstyle mpadded menclose mphantom".split(
				" ",
			),
		],
		allowedAttributes: {
			"*": ["class", "data-source-offset", "style", "aria-hidden", "title"],
			img: ["data-image", "alt"],
			code: ["data-language"],
			div: ["data-note-start", "data-note-end"],
			math: ["display"],
			annotation: ["encoding"],
			svg: ["viewbox", "width", "height", "preserveaspectratio"],
			path: ["d"],
			line: ["x1", "y1", "x2", "y2"],
			th: ["colspan", "rowspan"],
			td: ["colspan", "rowspan"],
			ol: ["start"],
		},
		allowedStyles: { "*": allowedStyles },
		nonTextTags: ["script", "style", "textarea", "option", "iframe", "object", "template"],
	});
}
let renderer;
const processors = new Map();
async function processor(root) {
	const options = markdownOptions({
		expressiveCodeConfig,
		markdownConfig: {
			...markdownConfig,
			plantuml: { ...markdownConfig.plantuml, enable: false },
		},
		permalinkConfig,
		siteConfig,
	});
	for (const plugin of options.remarkPlugins) {
		if (Array.isArray(plugin) && plugin[1]?.permalink)
			plugin[1].postsDir = join(root, "src/content/posts");
	}
	options.remarkPlugins.unshift(inspectProse);
	options.rehypePlugins.unshift(positions);
	options.rehypePlugins.push(
		[
			rehypeExpressiveCode,
			{
				...codeOptions(expressiveCodeConfig, { deferLines: false }),
				customCreateRenderer: async options => {
					renderer ??= createRenderer(options);
					const result = await renderer;
					return { ...result, baseStyles: "", themeStyles: "", jsModules: [] };
				},
			},
		],
		staticMarkup,
	);
	return createMarkdownProcessor({ ...options, syntaxHighlight: false });
}

export async function renderArticle(root, body, checkLayout = false) {
	ensure(typeof body === "string" && Buffer.byteLength(body) < 4_000_000, "正文过大");
	if (!processors.has(root)) processors.set(root, processor(root));
	const md = await processors.get(root);
	const { code, metadata } = await md.render(body, {
		fileURL: pathToFileURL(join(root, "src/content/posts/editor-preview.md")),
		frontmatter: checkLayout ? { layoutIssues: [] } : {},
	});
	const html = clean(code);
	const ec = html.includes("expressive-code") && (await renderer);
	return { html, styles: ec ? ec.baseStyles + ec.themeStyles : "", issues: metadata.frontmatter.layoutIssues };
}
