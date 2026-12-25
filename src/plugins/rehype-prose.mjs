// Keep the original paragraph/list item, inline nodes and source positions.
// Notes, copy, navigation and the editor all rely on these elements.
const opaque = new Set([
	"pre",
	"code",
	"math",
	"svg",
	"kbd",
	"samp",
	"script",
	"style",
]);
const blocks = new Set([
	"p",
	"ul",
	"ol",
	"div",
	"blockquote",
	"pre",
	"table",
	"figure",
	"section",
]);
const text = (value) => ({ type: "text", value });
const span = (name, children, role) => ({
	type: "element",
	tagName: "span",
	properties: { className: [name], ...(role ? { role } : {}) },
	children,
});
const hasClass = (node, name) => node?.properties?.className?.includes(name);
const plain = (node) =>
	node.type === "text"
		? node.value
		: (node.children?.map(plain).join("") ?? "");

function addClass(node, name) {
	node.properties.className ??= [];
	node.properties.className.push(name);
}

// Only classify inline code that belongs to this sentence. Keep the text of
// every token intact for copying, bookmarks, and the editor's source offsets.
function inlineCode(nodes, result = []) {
	for (const node of nodes) {
		if (node.tagName === "code") result.push(node);
		else if (
			node.children &&
			node.tagName !== "a" &&
			!hasClass(node, "katex") &&
			!opaque.has(node.tagName)
		)
			inlineCode(node.children, result);
	}
	return result;
}

function styleTokens(nodes) {
	const seen = new Set();
	for (const node of nodes) {
		const value = plain(node);
		if (/^[a-zA-Z]['′]{0,2}$/u.test(value)) {
			addClass(node, "prose-symbol");
			if (value.length > 1) addClass(node, "prose-primed");
		} else if (/^\([a-zA-Z]['′]?,\s*[a-zA-Z]['′]?\)$/u.test(value)) {
			addClass(node, "prose-coordinate");
		} else if (/^\d+(?:\.\d+)?$/.test(value)) {
			addClass(node, "prose-number");
		} else if (/[=<>]|\s[-+*/%]\s/.test(value)) {
			addClass(node, "prose-expression");
		} else if (seen.has(value)) {
			addClass(node, "prose-repeated");
		}
		seen.add(value);
	}
}

// Accept a delimited term, never infer a label by splitting a sentence
// at the first comma. Long values, URLs and inline math stay in their text.
function definition(nodes, explicit) {
	const [first, next] = nodes;
	if (!first) return;
	let term;
	let separator;
	let rest;
	if (first.tagName === "code" || first.tagName === "strong") {
		const match = next?.type === "text" && /^(\s*[：:]\s*)/u.exec(next.value);
		if (match) {
			term = first;
			separator = match[0];
			rest = [text(next.value.slice(separator.length)), ...nodes.slice(2)];
		} else {
			// Both **Label**: and **Label:** are common in these posts.
			const last = first.children.at(-1);
			if (
				first.tagName !== "strong" ||
				last?.type !== "text" ||
				!/[：:]$/.test(last.value)
			)
				return;
			term = {
				...first,
				children: [
					...first.children.slice(0, -1),
					text(last.value.slice(0, -1)),
				],
			};
			separator = last.value.slice(-1);
			rest = nodes.slice(1);
		}
	} else if (first.type === "text" && explicit) {
		const match = /^([\p{Script=Han}]{2,8})([：:]\s*)/u.exec(first.value);
		if (!match) return;
		term = text(match[1]);
		separator = match[2];
		rest = [text(first.value.slice(match[0].length)), ...nodes.slice(1)];
	} else return;
	if (rest[0]?.type === "text" && /^\s*\/\//.test(rest[0].value)) return;
	if (!rest.some((child) => child.type !== "text" || child.value.trim()))
		return;
	const size = plain(term)
		.trim()
		.replace(/[^ -~]/g, "xx").length;
	if (!size || size > 30) return;
	styleTokens(inlineCode(rest));
	return span("prose-definition", [
		span(
			"prose-term",
			[term, span("prose-separator", [text(separator)])],
			"term",
		),
		span("prose-meaning", rest, "definition"),
	]);
}

// Classify the run we're actually typesetting. Don't count TeX (KaTeX emits
// both MathML and HTML), filenames, or link targets as words of Chinese prose.
const han = /\p{Script=Han}/u;
const shortLabel =
	/^(\s*)(例如?|示例|提示|注意(?:事项)?|说明|来源|注|特点|输入|输出|格式|难度|关键词|原文|小结|结果|备注|明文|密文|密钥|参考|功能|定义|性质|数学表达)(?=[：:](?!\/\/))/u;
const phraseEnd =
	/(?:[a-zA-Z][a-zA-Z0-9]{1,6}[ \u00a0]+\p{Script=Han}{2,4}|\p{Script=Han}{3,5})[。！？](?=\s*$)/u;

function inlineStyle(code) {
	const value = plain(code);
	if (han.test(value)) addClass(code, "prose-cjk");
	if (value.length > 16 && /[\\/]/.test(value)) addClass(code, "prose-path");
	else if (value.length > 20) addClass(code, "prose-long");
	else if (/\s/.test(value)) addClass(code, "prose-unit");
}

// KaTeX permits line breaks *between* bases. A long indivisible base can
// exceed a nested list on mobile, especially at the largest reader size.
// Leave the renderer's math tree, its accessible name and display IDs alone.
function wideMath(node) {
	if (!hasClass(node, "katex")) return false;
	const visual = node.children.find((child) => hasClass(child, "katex-html"));
	return visual?.children.some(
		(part) => hasClass(part, "base") && plain(part).length >= 12,
	);
}

function letterLabel(nodes, index, values) {
	const before = nodes[index - 1]?.value?.trimEnd() ?? "";
	if (/(?:字母|字符|选项|按键|标签|编号|大写|小写)$/u.test(before)) return true;
	// In “字母 A、B 和 C” the label applies to the whole enumeration.
	if (!/^(?:、|和|与|或|及|到|至|\/|～)$/u.test(before.trim())) return false;
	const last = values.get(nodes[index - 2]);
	return last?.tagName === "span" && /^[a-zA-Z]$/.test(plain(last));
}

// Inspect the whole MathML row. Read the decoded text so escaped characters
// stay text, and never take a name or number out of a larger formula.
function proseValue(nodes, index, { values, unconfirmed }) {
	const node = nodes[index];
	const math = node.children.find((n) => hasClass(n, "katex-mathml"));
	const semantics = math?.children[0]?.children?.[0];
	if (semantics?.tagName !== "semantics") return;
	const [row, annotation] = semantics.children;
	if (
		row?.tagName !== "mrow" ||
		!row.children.length ||
		annotation?.tagName !== "annotation" ||
		annotation.properties.encoding !== "application/x-tex"
	)
		return;
	const source = plain(annotation);
	const tex = source.trim();
	const leaf = row.children.length === 1 ? row.children[0].tagName : null;
	const value = plain(row);
	let tag = "span";
	if (leaf === "mn" && /^\d+(?:\.\d+)?$/.test(tex)) {
		if (value !== tex) return;
	} else if (leaf === "mi" && /^[a-zA-Z]$/.test(tex)) {
		if (value !== tex) return;
		if (!letterLabel(nodes, index, values)) tag = "var";
	} else if (
		leaf === "mtext" &&
		(/^\\text\{[^{}]*\}$/.test(tex) || /^\p{Script=Han}+$/u.test(tex))
	) {
		if (!value.trim()) return;
		if (/^[a-zA-Z_]\w*(?:_\w+|\([^()]*\)|\[[^\]]+\])$/.test(value))
			tag = "code";
	} else if (
		/^[a-zA-Z]{3,}$/.test(tex) &&
		tex === value &&
		row.children.every((part) => part.tagName === "mi")
	) {
		// Adjacent letters can be a product. Require an exact token in this
		// article's own code, including snippets later in the article.
		unconfirmed.add(tex);
		tag = "code";
	} else return;

	// Legacy passage links used the MathML, annotation and visual copy together.
	// Only simplify a token if that exact sequence can be recovered on demand.
	if (plain(node) !== value + source + value) return;
	const result = {
		type: "element",
		tagName: tag,
		properties: { dataProseTex: source },
		children: [text(value)],
	};
	if (tag === "var") addClass(result, "prose-variable");
	if (tag === "code") {
		inlineStyle(result);
		addClass(result, "prose-notation");
	}
	return result;
}

// Split only plain text. Keep the original p/li and its position; note anchors,
// copying, and the editor's source navigation all depend on them.
function markText(children, at, start, size, name) {
	const content = children[at].value;
	const before = content.slice(0, start);
	const after = content.slice(start + size);
	children.splice(
		at,
		1,
		...(before ? [text(before)] : []),
		span(name, [text(content.slice(start, start + size))]),
		...(after ? [text(after)] : []),
	);
}

function canIndent(content, words) {
	return (
		words.length >= 38 &&
		content[0]?.type === "text" &&
		/^[“「（《\p{Script=Han}]/u.test(words) &&
		!/^.{1,6}[：:]/u.test(words) &&
		content.filter((n) => hasClass(n, "katex") || hasClass(n, "prose-math-run"))
			.length < 4
	);
}

function typesetRun(node, parent, inline) {
	const content = inline.filter((n) => n.type !== "text" || n.value.trim());
	if (!content.length) return;
	const first = content[0];
	const inFlow =
		node.tagName === "p" && (!parent?.tagName || parent.tagName === "section");
	if (content.length === 1) {
		if (hasClass(first, "katex")) {
			addClass(node, "prose-equation");
			return;
		}
		if (inFlow && first.tagName === "strong") {
			addClass(node, "prose-lead");
			return;
		}
	}
	if (
		inline.some(
			(n) =>
				n.type === "raw" ||
				n.tagName === "img" ||
				n.tagName === "br" ||
				hasClass(n, "katex-display"),
		)
	)
		return;

	const words = content
		.filter(
			(n) => n.type === "text" || n.tagName === "strong" || n.tagName === "em",
		)
		.map(plain)
		.join("")
		.replace(/\s/g, "");
	const label = first.type === "text" && shortLabel.exec(first.value);
	if (inFlow && !label && canIndent(content, words))
		addClass(node, "prose-indent");

	// Work backwards: both matches can be in the same text node.
	const firstIndex = inline.indexOf(first);
	const last = content.at(-1);
	const end =
		last.type === "text" && words.length >= 22 && phraseEnd.exec(last.value);
	if (end)
		markText(
			node.children,
			inline.lastIndexOf(last),
			end.index,
			end[0].length,
			"prose-end",
		);
	if (label)
		markText(
			node.children,
			firstIndex,
			label[1].length,
			label[2].length,
			"prose-label",
		);
}

// Keep KaTeX and the code nodes intact. The same identifier can occur before
// its first formula, so resolve repeated names once, within this article.
function collectNotation(node, parent, inline, codes, notation) {
	// Look through emphasis for adjacent text, without flattening the document.
	const tokens = inline.flatMap((n) =>
		["strong", "em", "del"].includes(n.tagName) ? n.children : n,
	);
	const mixed = tokens.some((n) => hasClass(n, "katex"));
	const list = node.tagName === "li" ? parent : null;
	if (mixed) {
		notation.runs.push(node);
		if (list) notation.lists.add(list);
	}
	for (const code of codes) {
		const name = plain(code);
		const reusable = /^[a-zA-Z_]\w+(?:\.\w+)*(?:\(\))?$/.test(name);
		if (!mixed && !reusable && !list) continue;
		const i = tokens.indexOf(code);
		if (i < 0) continue;
		if (mixed && reusable) notation.names.add(name);
		const before = i > 0 ? tokens[i - 1] : null;
		const after = tokens[i + 1];
		notation.uses.push({ code, name, mixed, list, before, after });
	}
}

function styleNotation({
	names,
	lists,
	uses,
	runs,
	values,
	snippets,
	unconfirmed,
}) {
	for (const { code, name, mixed, list, before, after } of uses) {
		// Adjacent lines of one explanation share the style. Nested lists,
		// unrelated sections and ordinary Chinese labels keep their own style.
		const related = lists.has(list) && !hasClass(code, "prose-cjk");
		if (!mixed && !related && !names.has(name)) continue;
		addClass(code, "prose-notation");
		// Supply a gap only on a touching edge. Existing spaces, punctuation
		// and the start of a new line already provide their own separation.
		if (hasClass(before, "katex") || /[\p{L}\p{N}]$/u.test(before?.value ?? ""))
			addClass(code, "prose-gap-start");
		if (hasClass(after, "katex") || /^[\p{L}\p{N}]/u.test(after?.value ?? ""))
			addClass(code, "prose-gap-end");
	}
	// Keep the original math until list layout and punctuation have been decided.
	for (const node of runs) {
		addClass(node, "prose-mixed");
		pairPunctuation(node.children);
	}
	for (const snippet of snippets) {
		if (!unconfirmed.size) break;
		for (const [word] of plain(snippet).matchAll(/\w+/g))
			unconfirmed.delete(word);
	}
	for (const [node, replacement] of values) {
		if (!unconfirmed.has(replacement.properties.dataProseTex.trim()))
			Object.assign(node, replacement);
	}
}

// A space after inline math can let a comma start the next line. Keep the
// punctuation outside the selectable code / formula, including its spacing.
function pairPunctuation(nodes) {
	for (let i = nodes.length - 2; i >= 0; i--) {
		const token = nodes[i];
		const next = nodes[i + 1];
		if (
			next.type !== "text" ||
			(token.tagName !== "code" &&
				!hasClass(token, "katex") &&
				!hasClass(token, "prose-math-run"))
		)
			continue;
		const mark =
			/^[ \t]*(?:[，。！？：；、）】》”」』,!?;]|\.(?![\w./]))/u.exec(
				next.value,
			);
		if (!mark) continue;
		nodes[i] = span("prose-tail", [token, text(mark[0])]);
		const rest = next.value.slice(mark[0].length);
		if (rest) nodes[i + 1] = text(rest);
		else nodes.splice(i + 1, 1);
	}
}

function format(node, explicit, parent, notation) {
	const children = node.children;
	const end = children.findIndex((child) => blocks.has(child.tagName));
	const inline = end < 0 ? children : children.slice(0, end);
	let row = definition(inline, explicit);
	if (!row) {
		const codes = inlineCode(inline);
		if (codes.length < 3) {
			if (!explicit) {
				for (const code of codes) inlineStyle(code);
				if (codes.length)
					collectNotation(node, parent, inline, codes, notation);
				typesetRun(node, parent, inline);
			}
			return;
		}
		styleTokens(codes);
		row = span("prose-sequence", inline);
		// Keep short phrases on either side of symbols together. Long Chinese
		// runs need normal CJK line breaking, particularly on a narrow screen.
		if (
			node.tagName === "li" &&
			codes.some((code) => hasClass(code, "prose-symbol"))
		) {
			const sentence = plain(row);
			if (sentence.length <= 80 && !/\p{Script=Han}{13}/u.test(sentence))
				addClass(row, "prose-phrases");
		}
	}
	node.children = [row, ...children.slice(inline.length)];
}

// A colon can introduce a step, a caption, or an ordinary sentence. Allocate
// a shared column only to a real group of fields. Do not align unrelated
// items, numbered steps or a parent item with its nested list.
function layoutList(node, explicit) {
	const items = node.children.filter((child) => child.tagName === "li");
	if (!items.length || (!explicit && items.length < 2)) return;
	const labels = [];
	for (const item of items) {
		const first = item.children.find((child) => child.type === "element");
		const row = first?.tagName === "p" ? first.children[0] : first;
		if (!hasClass(row, "prose-definition")) return;
		if (
			!explicit &&
			item.children.some((child) => child !== first && child.type === "element")
		)
			return;
		labels.push(row.children[0].children[0]);
	}
	if (explicit || labels.every((label) => label.tagName === "code")) {
		const width = Math.max(
			...labels.map((label) => plain(label).replace(/[^ -~]/g, "xx").length),
		);
		if (width > 16 && !explicit) {
			addClass(node, "prose-signatures");
			return;
		}
		addClass(node, "prose-definitions");
		if (width <= 3) addClass(node, "prose-compact");
		else if (width > 11) addClass(node, "prose-wide");
	} else if (
		labels.every((label) => label.tagName === "strong") &&
		items.some((item) => plain(item).length > 60)
	) {
		addClass(node, "prose-passages");
	}
}

// A dash often starts a paragraph in older posts. Keep the li nodes and their
// text for passage links, editor offsets and selections, even when the group
// reads as prose. Only inspect direct lists in the document or one chapter.
const explanation = /(?:思路|分析|解答|原理|证明|推导|求解|介绍)$/u;
const continuation =
	/^(?:于是|因此|所以|接着|那么|由于|随后|然后|这里|此时|其中|同理|从而|也就是说|这样|最后|接下来|再由|因为)/u;

function sentenceText(node) {
	if (node.type === "text") return node.value;
	if (
		opaque.has(node.tagName) ||
		node.tagName === "a" ||
		hasClass(node, "katex") ||
		hasClass(node, "katex-display") ||
		(blocks.has(node.tagName) && node.tagName !== "p")
	)
		return "";
	return node.children?.map(sentenceText).join("") ?? "";
}

function readsAsProse(lines, heading) {
	if (lines.length === 1) return true;
	// A repeated field name, a set of short alternatives, or a list of links
	// should still look like a list, including under a narrative heading.
	if (lines.filter((line) => /^.{1,10}[：:]/u.test(line)).length >= 2)
		return false;
	const sentences = lines.filter(
		(line) => (line.match(/\p{Script=Han}/gu)?.length ?? 0) >= 8,
	);
	if (sentences.length * 2 < lines.length) return false;
	return (
		explanation.test(heading) ||
		(sentences.length >= 2 &&
			lines.slice(1).some((line) => continuation.test(line)))
	);
}

function styleParagraphList(node, heading) {
	const items = node.children.filter((child) => child.tagName === "li");
	if (!items.length || items.some((item) => hasClass(item, "task-list-item")))
		return;
	const lines = items.map((item) =>
		item.children.map(sentenceText).join("").trim(),
	);
	if (!readsAsProse(lines, heading)) return;
	addClass(node, "prose-flow");
	for (const [index, item] of items.entries()) {
		let run = item.children.filter((n) => n.type !== "text" || n.value.trim());
		if (run.length === 1 && run[0].tagName === "p") run = run[0].children;
		// Do not let an indent propagate to sublists, figures or code blocks.
		if (
			run.some(
				(n) =>
					blocks.has(n.tagName) ||
					n.type === "raw" ||
					n.tagName === "br" ||
					n.tagName === "img" ||
					hasClass(n, "katex-display"),
			)
		)
			continue;
		if (run.length === 1 && run[0].tagName === "strong")
			addClass(item, "prose-lead");
		else if (canIndent(run, lines[index].replace(/\s/g, "")))
			addClass(item, "prose-indent");
	}
}

function layoutParagraphLists(parent) {
	let heading = "";
	let previous;
	for (const node of parent.children) {
		if (node.type !== "element") continue;
		if (/^h[1-6]$/.test(node.tagName)) heading = plain(node).trim();
		if (
			node.tagName === "ul" &&
			!node.properties.className?.length &&
			!(previous?.tagName === "p" && /[：:]\s*$/u.test(plain(previous)))
		)
			styleParagraphList(node, heading);
		previous = node;
	}
}

function walk(
	node,
	notation,
	parent,
	parentExplicit = false,
	parentTable = false,
) {
	if (!node.children || hasClass(node, "katex")) return;
	if (opaque.has(node.tagName)) {
		if (node.tagName === "pre" || node.tagName === "code")
			notation.snippets.push(node);
		return;
	}
	const explicit = parentExplicit || node.tagName === "parameters";
	const insideTable = parentTable || node.tagName === "table";
	if (node.tagName === "parameters") {
		node.tagName = "div";
		addClass(node, "prose-parameters");
		if (
			node.properties.hasDirectiveLabel ||
			node.properties["has-directive-label"]
		) {
			const label = node.children.find((child) => child.tagName === "p");
			if (label) addClass(label, "prose-parameter-title");
			delete node.properties.hasDirectiveLabel;
			delete node.properties["has-directive-label"];
		}
	}
	for (const [index, child] of node.children.entries()) {
		const name = child.properties?.dataProseColon;
		if (child.tagName === "span" && typeof name === "string") {
			node.children[index] = text((/^\d/.test(name) ? ":" : "：") + name);
		} else if (child.type === "element")
			walk(child, notation, node, explicit, insideTable);
	}
	const cell = node.tagName === "th" || node.tagName === "td";
	const prose = node.tagName === "p" || node.tagName === "li";
	// Collect before format() wraps definitions, then apply after list layout.
	if (!explicit && (cell || (prose && !insideTable))) {
		for (const [index, child] of node.children.entries()) {
			if (!hasClass(child, "katex")) continue;
			if (
				!cell &&
				!node.children.some(
					(other) =>
						other !== child && (other.type !== "text" || other.value.trim()),
				)
			)
				continue;
			const value = proseValue(node.children, index, notation);
			if (value) notation.values.set(child, value);
		}
	}
	if (insideTable) return;
	if (prose) format(node, explicit, parent, notation);
	if (prose && !hasClass(node, "prose-equation")) {
		for (const [index, child] of node.children.entries()) {
			if (!notation.values.has(child) && wideMath(child))
				node.children[index] = span("prose-math-run", [child]);
		}
	}
	if (node.tagName === "ul") layoutList(node, explicit);
	if (!explicit && (node.type === "root" || hasClass(node, "markdown-section")))
		layoutParagraphLists(node);
}

export function rehypeProse() {
	return (tree) => {
		const notation = {
			names: new Set(),
			lists: new Set(),
			uses: [],
			runs: [],
			values: new Map(),
			snippets: [],
			unconfirmed: new Set(),
		};
		walk(tree, notation);
		styleNotation(notation);
	};
}
