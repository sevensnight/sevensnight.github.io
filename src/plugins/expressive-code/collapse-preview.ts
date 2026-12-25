import { definePlugin } from "@expressive-code/core";
import type { ExpressiveCodeConfig } from "../../types/config";
import { readingKey } from "../../utils/reading-key.mjs";
import type { Element, ElementContent } from "hast";

function findCode(node: Element): Element | undefined {
	if (node.tagName === "code") return node;
	for (const child of node.children) {
		if (child.type !== "element") continue;
		const found = findCode(child);
		if (found) return found;
	}
}

function hasClass(node: ElementContent | undefined, name: string): node is Element {
	return node?.type === "element" && String(node.properties.className) === name;
}

// Keep raw source once. Store UTF-16 token lengths and a color palette instead
// of thousands of HTML tags. Unknown markup (diff, nested folds, custom
// annotations, nonstandard gutters) stays verbatim in the original renderer.
function deferCodeLines(group: Element, preview: number, source: string[]) {
	const code = findCode(group);
	if (!code || code.children.length !== source.length || preview >= source.length) return;
	const palette = ["", "indent"];
	const runs: number[][] = [];
	let numbered: boolean | undefined;
	for (let i = preview; i < source.length; i++) {
		const line = code.children[i];
		if (!hasClass(line, "ec-line")) return;
		const gutter = line.children[0];
		const hasGutter = hasClass(gutter, "gutter");
		numbered ??= hasGutter;
		if (hasGutter !== numbered || line.children.length !== (numbered ? 2 : 1)) return;
		if (hasGutter) {
			const ln = gutter.children[0];
			if (!hasClass(ln, "ln") || gutter.children.length !== 1 ||
				ln.children[0]?.type !== "text" || ln.children[0].value !== String(i + 1)) return;
		}
		const body = line.children.at(-1);
		if (!hasClass(body, "code")) return;
		const indent = line.properties.style;
		if (indent && !/^--ecIndent:\d+ch$/.test(String(indent))) return;
		const tokens = [indent ? Number.parseInt(String(indent).slice(11), 10) : 0];
		let plain = "";
		for (const part of body.children) {
			if (part.type === "text") {
				if (part.value !== "\n") {
					tokens.push(0, part.value.length);
					plain += part.value;
				}
				continue;
			}
			if (part.type !== "element" || part.tagName !== "span" || part.children.length !== 1) return;
			// Some grammars color the whitespace inside the indent span.
			// Only flatten that wrapper when it contains whitespace alone.
			const indentSpan = hasClass(part, "indent");
			let child = part.children[0];
			if (indentSpan && child.type === "element" && child.tagName === "span" && child.children.length === 1) {
				child = child.children[0];
				if (child.type !== "text" || /\S/.test(child.value)) return;
			}
			if (child.type !== "text") return;
			const style = part.properties.style;
			const key = indentSpan ? "indent" : style;
			if (typeof key !== "string" || (key !== "indent" && !/^--\w+:[#\w. -]+(?:;--\w+:[#\w. -]+)*;?$/.test(key))) return;
			let id = palette.indexOf(key);
			if (id < 0) id = palette.push(key) - 1;
			tokens.push(id, child.value.length);
			plain += child.value;
		}
		if (plain !== source[i]) return;
		runs.push(tokens);
	}
	code.children.splice(preview, source.length - preview, {
		type: "element",
		tagName: "div",
		properties: {
			className: ["ec-tail"],
			"data-ec-runs": JSON.stringify([palette, runs]),
			"data-ec-start": preview + 1,
			"data-ec-numbered": numbered ? "1" : "0",
		},
		children: [{ type: "text", value: source.slice(preview).join("\n") }],
	});
}

// 直接给代码块写入行数，浏览器首次绘制时就能留出准确的折叠高度。
export function pluginCollapsePreview(config: ExpressiveCodeConfig["collapsible"], defer = true) {
	return definePlugin({
		name: "Collapse preview",
		hooks: {
			postprocessRenderedBlockGroup({ renderedGroupContents, renderData }) {
				if (renderedGroupContents.length !== 1) return;
				const { codeBlock } = renderedGroupContents[0];
				const lineCount = codeBlock.getLines().length;
				const props = renderData.groupAst.properties;
				props["data-code-key"] = readingKey(codeBlock.language + "\n" + codeBlock.code);
				props["data-code-line-count"] = lineCount;
				if (!config.enable) return;
				if (!config.defaultCollapsed || lineCount < config.lineThreshold) return;
				if (!Number.isInteger(config.previewLines) || config.previewLines < 1) return;

				props["data-collapse-preview"] = "";
				if (defer) deferCodeLines(renderData.groupAst, config.previewLines, codeBlock.getLines().map(line => line.text));
				props.style = `${props.style ? `${props.style};` : ""}--code-collapse-preview-lines:${config.previewLines}`;
			},
		},
	});
}
