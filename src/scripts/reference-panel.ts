import { mount, unmount } from "svelte";
import ReferencePane from "@/components/features/posts/ReferencePane.svelte";
import { codeTarget, parseCodeAnchor } from "@/utils/reading-anchor";

import { catalog, type ReadingEntry } from "./study/catalog";
export { catalog, type ReadingEntry };

export interface Reference {
	entry?: ReadingEntry;
	body?: HTMLElement;
	heading?: HTMLElement;
	lineAnchor?: string;
	href: string;
}

function pathKey(path: string) {
	return decodeURI(new URL(path, location.origin).pathname).replace(/\/$/, "").normalize("NFC");
}

function publicBody(scope: ParentNode) {
	return scope.querySelector<HTMLElement>(
		"#post-container:not([data-encrypted],[data-draft]):has([data-compare]) .markdown-content",
	) ?? undefined;
}

// A range link resolves to the same code block as its other ranges. Keep
// the full line anchor in the pane, without inserting a temporary DOM id.
export function referenceLocation(body: HTMLElement, hash: string) {
	const id = decodeURIComponent(hash.replace(/^#/,""));
	const code = codeTarget(body,id);
	if (code) return { heading: code.block, lineAnchor:id };
	const heading = id ? [...body.querySelectorAll<HTMLElement>("[id]")].find(node => node.id === id) : undefined;
	return { heading };
}

export function referenceLabel(source: Reference) {
	const lines = source.lineAnchor && parseCodeAnchor(source.lineAnchor);
	if (lines) return "代码 · 第 " + lines.start + (lines.end === lines.start ? "" : "–" + lines.end) + " 行";
	const el = source.heading;
	if (el?.matches("img")) return "图片";
	if (el?.matches(".katex,.katex-display")) return "公式";
	return "引用位置";
}

export async function openReference(anchor: HTMLElement, url: URL | null, pinned: boolean, dismiss: () => void, signal: AbortSignal) {
	let target: Reference;
	const local = publicBody(document);
	if (!url || url.pathname === location.pathname) {
		if (!local) return;
		const spot = url ? referenceLocation(local,url.hash) : {heading: local.querySelector<HTMLElement>("h1,h2,h3,h4,h5,h6") ?? undefined};
		if (url && !spot.heading) return;
		target = {body:local, ...spot, href:location.pathname};
	} else {
		const entries = await catalog(signal);
		const entry = entries.find(item => item.paths.some(path => pathKey(path) === pathKey(url.pathname)));
		if (!entry) return;
		target = { entry, href: entry.paths[0] + url.hash };
	}
	if (signal.aborted || !anchor.isConnected || document.querySelector("dialog[open]")) return;
	// Share the TOC's stacking context outside the transformed article grid.
	// Otherwise a pane mounted on body always covers the floating controls.
	const host = document.querySelector(".floating-controls-container")?.parentElement ?? document.body;
	const instance = mount(ReferencePane, {
		target: host, props: { anchor, initial: target, startPinned: pinned, dismiss },
	});
	return { close: () => { void unmount(instance); }, pinned: () => instance.isPinned() };
}

// Only an explicit pin or selection can load a second article. Even then,
// an index miss, redirect, protected marker or unrelated page fails closed.
export async function loadArticle(entry: ReadingEntry, signal: AbortSignal) {
	const url = new URL(entry.paths[0], location.origin);
	if (url.origin !== location.origin || url.search || url.hash) throw new Error();
	const response = await fetch(url, { signal, redirect: "error", credentials: "omit" });
	if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) throw new Error();
	// Template contents in a detached document are inert. No images, scripts,
	// custom elements or player instances from the source page are activated.
	const template = document.implementation.createHTMLDocument().createElement("template");
	template.innerHTML = await response.text();
	const body = publicBody(template.content);
	if (!body || pathKey(body.closest<HTMLElement>("[data-article-url]")!.dataset.articleUrl!) !== pathKey(url.pathname)) throw new Error();
	return body;
}

export function sectionTitle(heading?: Element) {
	return heading?.textContent?.trim().replace(/\s*#$/, "").trim() || "开篇";
}

// Rebuild only inert text formatting and native MathML, never clone IDs,
// event handlers, links, embedded media or code-action controls into the page.
const mathTags = new Set("math mrow mi mn mo mtext mspace msub msup msubsup mfrac msqrt mroot mover munder munderover mtable mtr mtd mstyle mpadded mfenced semantics menclose".split(" "));
const tags = new Set("p b strong em i s u br code sub sup ol ul li blockquote table thead tbody tr th td".split(" "));

function copyText(source: Node, parent: Element, limit: { nodes: number; chars: number; clipped: boolean }) {
	if (--limit.nodes <= 0 || limit.chars <= 0) return;
	if (source.nodeType === Node.TEXT_NODE) {
		const text = (source.textContent ?? "").slice(0, limit.chars);
		parent.append(text);
		limit.chars -= text.length;
		return;
	}
	if (!(source instanceof Element)) return;
	if (source.matches("script,style,template,iframe,svg,button,textarea,annotation,.katex-html,.anchor,.anchor-icon,[hidden]")) return;
	const tag = source.localName;
	let out = parent;
	if (tag === "pre") {
		const lines = source.querySelectorAll(".ec-line .code");
		const code = lines.length ? [...lines].slice(0, 100).map(line => line.textContent).join("\n") : source.textContent ?? "";
		const pre = document.createElement("pre");
		pre.textContent = code.slice(0, Math.min(limit.chars, 5000));
		if (lines.length > 100 || pre.textContent.length < code.length) limit.clipped = true;
		limit.chars -= pre.textContent.length;
		parent.append(pre);
		return;
	}
	if (tags.has(tag)) out = document.createElement(tag);
	else if (mathTags.has(tag)) {
		out = document.createElementNS("http://www.w3.org/1998/Math/MathML", tag);
		if (tag === "math" && source.closest(".katex-display")) out.setAttribute("display", "block");
	}
	if (out !== parent) parent.append(out);
	for (const child of source.childNodes) {
		if (limit.nodes <= 0 || limit.chars <= 0) break;
		copyText(child, out, limit);
	}
}

export function showSection(panel: HTMLElement, body: HTMLElement, heading?: HTMLElement, lineAnchor?: string) {
	const fragment = document.createElement("div");
	const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT, {
		acceptNode(node) {
			const item = node as Element;
			if (item.matches("script,style,button,template,iframe,svg,.code-tools,.table-tools,[hidden]")) return NodeFilter.FILTER_REJECT;
			if (item.matches("h1,h2,h3,h4,h5,h6,p,ul,ol,pre,table,blockquote,.katex-display")) return NodeFilter.FILTER_ACCEPT;
			return NodeFilter.FILTER_SKIP;
		},
	});
	if (heading && body.contains(heading)) walker.currentNode = heading;
	const budget = { nodes: 3600, chars: 14000, clipped: false };
	if (heading && body.contains(heading) && !heading.matches("h1,h2,h3,h4,h5,h6")) {
		const target = heading.closest("p,li,blockquote,td") ?? heading;
		const code = lineAnchor && codeTarget(body,lineAnchor);
		if (code) {
			const lines = code.frame.querySelectorAll("pre .ec-line .code");
			const start = Math.max(1,code.start - 3);
			const end = Math.min(code.end === 1 ? 70 : code.end + 3,start + 99,lines.length);
			const pre = document.createElement("pre");
			for (let i=start; i<=end && budget.chars>0; i++) {
				const line = document.createElement(i>=code.start && i<=code.end ? "mark" : "span");
				line.textContent = i + "  " + (lines[i-1].textContent || "").slice(0,budget.chars) + "\n";
				budget.chars -= line.textContent.length;
				pre.append(line);
			}
			fragment.append(pre);
		} else if (heading.matches("img") && heading instanceof HTMLImageElement) {
			const image = document.createElement("img");
			const url = new URL(heading.currentSrc || heading.src, location.href);
			if (url.origin === location.origin && url.protocol === location.protocol) {
				image.src = url.href;
				image.alt = heading.alt;
				image.style.maxWidth = "100%";
				fragment.append(image);
			} else fragment.textContent = heading.alt || "请在原文中查看外部图片";
		} else copyText(target, fragment, budget);
		panel.replaceChildren(fragment);
		if (panel.parentElement) panel.parentElement.scrollTop = 0;
		return;
	}
	const depth = Number(heading?.tagName.slice(1)) || 6;
	let node = walker.nextNode() as Element | null;
	while (node && budget.nodes > 0 && budget.chars > 0 && fragment.childElementCount < 42) {
		if (node.matches("h1,h2,h3,h4,h5,h6")) {
			if (Number(node.tagName.slice(1)) <= depth && fragment.textContent?.trim()) break;
			const title = document.createElement("h4");
			title.textContent = sectionTitle(node);
			fragment.append(title);
		} else copyText(node, fragment, budget);
		node = walker.nextSibling() as Element | null;
	}
	if (!fragment.textContent?.trim()) fragment.textContent = "这段内容请在原文中查看。";
	else if (budget.clipped || budget.nodes <= 0 || budget.chars <= 0 || (node && fragment.childElementCount >= 42)) {
		const hint = document.createElement("small");
		hint.textContent = "本节较长，完整内容请查看原文。";
		fragment.append(hint);
	}
	panel.replaceChildren(fragment);
	if (panel.parentElement) panel.parentElement.scrollTop = 0;
}
