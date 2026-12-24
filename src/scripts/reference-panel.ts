import { mount, unmount } from "svelte";
import ReferencePane from "@/components/features/posts/ReferencePane.svelte";
import { hashTarget } from "./section-link";

export interface ReadingEntry {
	paths: string[];
	title: string;
	date: string;
	category?: string;
	description: string;
}

export interface Reference {
	entry?: ReadingEntry;
	body?: HTMLElement;
	heading?: HTMLElement;
	href: string;
}

let cached: ReadingEntry[] | undefined;

export async function catalog(signal: AbortSignal) {
	if (cached) return cached;
	const result = await fetch(import.meta.env.BASE_URL.replace(/\/$/, "") + "/api/reading-index.json", {
		signal, credentials: "omit", redirect: "error",
	});
	if (!result.ok) throw new Error("目录暂不可用");
	const entries: ReadingEntry[] = await result.json();
	if (!signal.aborted && import.meta.env.PROD) cached = entries;
	return entries;
}

function pathKey(path: string) {
	return decodeURI(new URL(path, location.origin).pathname).replace(/\/$/, "").normalize("NFC");
}

function publicBody(scope: ParentNode) {
	return scope.querySelector<HTMLElement>(
		"#post-container:not([data-encrypted],[data-draft]):has([data-compare]) .markdown-content",
	) ?? undefined;
}

export async function openReference(anchor: HTMLElement, url: URL | null, pinned: boolean, dismiss: () => void, signal: AbortSignal) {
	let target: Reference;
	const local = publicBody(document);
	if (!url || url.pathname === location.pathname) {
		const heading = url ? hashTarget(url.hash) : local?.querySelector<HTMLElement>("h1,h2,h3,h4,h5,h6");
		if (!local || (url && (!heading || !local.contains(heading)))) return;
		target = { body: local, heading: heading ?? undefined, href: location.pathname };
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

export function showSection(panel: HTMLElement, body: HTMLElement, heading?: HTMLElement) {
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
