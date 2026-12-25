import { readingKey } from "../../utils/reading-key.mjs";
import { codeTarget } from "../../utils/reading-anchor";
import { selectCodeLines } from "../code-tools.js";
import { updateFormulaOverflow } from "../formula-layout";
import { hashTarget } from "../section-link";

const prose = "p,li,blockquote,td,th,h1,h2,h3,h4,h5,h6,figcaption";
const ignore = "button,script,style,pre,.expressive-code,.katex,.anchor,.table-tools,[hidden]";
const ends =
	/^passage-([a-z0-9]{1,8})\.(\d{1,5})\.(\d{1,7})-([a-z0-9]{1,8})\.(\d{1,5})\.(\d{1,7})-([a-z0-9]{1,8})$/;
const heading = "h1,h2,h3,h4,h5,h6";

export function headingText(item: Element) {
	return (item.textContent || "").replace(/\s*#\s*$/, "").trim();
}

function textNodes(root: Element, legacy = false) {
	const skip = legacy ? ignore + ",[data-prose-tex]" : ignore;
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
		acceptNode(node) {
			return node.parentElement?.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
		},
	});
	const nodes: Text[] = [];
	while (walker.nextNode()) nodes.push(walker.currentNode as Text);
	return nodes;
}

// Older saved selections counted the MathML, TeX and visual copy in their
// paragraph key, but skipped all three in their offsets. Reconstruct these
// strings only when a saved link fails to resolve in the current markup.
function legacyText(root: Element | DocumentFragment) {
	if (!root.querySelector("[data-prose-tex]")) return root.textContent || "";
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	let result = "";
	while (walker.nextNode()) {
		const node = walker.currentNode as Text;
		const tex = node.parentElement?.getAttribute("data-prose-tex");
		result += tex ? node.data + tex + node.data : node.data;
	}
	return result;
}

// Anchor to the surrounding paragraph, not absolute document offsets or a
// plaintext quote in the query string. Occurrences distinguish repeated text.
const blockCache = new WeakMap<HTMLElement, Map<string, Element[]>>();
const legacyBlockCache = new WeakMap<HTMLElement, Map<string, Element[]>>();
function paragraphs(body: HTMLElement, legacy = false) {
	const cache = legacy ? legacyBlockCache : blockCache;
	const existing = cache.get(body);
	if (existing) return existing;
	const blocks = new Map<string, Element[]>();
	for (const item of body.querySelectorAll(prose)) {
		if (item.closest(ignore)) continue;
		const key = readingKey(legacy ? legacyText(item) : item.textContent || "");
		if (!blocks.has(key)) blocks.set(key, []);
		blocks.get(key)!.push(item);
	}
	cache.set(body, blocks);
	return blocks;
}
function point(body: HTMLElement, node: Node, offset: number, end = false) {
	// Whole-paragraph selection (notably on touch devices) can use a child
	// index on the containing element instead of an offset within a Text node.
	if (node.nodeType === Node.ELEMENT_NODE) {
		const child = node.childNodes[offset - Number(end)];
		const texts = child instanceof Element ? textNodes(child) : child instanceof Text ? [child] : [];
		const text = end ? texts.at(-1) : texts[0];
		if (!text) return;
		node = text;
		offset = end ? text.length : 0;
	}
	const block = node.parentElement?.closest(prose);
	if (!block || !body.contains(block) || node.nodeType !== Node.TEXT_NODE) return;
	const key = readingKey(block.textContent || "");
	const occurrence = paragraphs(body).get(key)?.indexOf(block);
	if (occurrence == null || occurrence < 0) return;
	for (const text of textNodes(block)) {
		if (text === node) return key + "." + occurrence + "." + offset;
		offset += text.length;
	}
}

export function passageAnchor(body: HTMLElement, range: Range) {
	if (!body.contains(range.commonAncestorContainer) || range.collapsed) return;
	const first = point(body, range.startContainer, range.startOffset);
	const last = point(body, range.endContainer, range.endOffset, true);
	const label = range.toString().trim();
	if (!first || !last || !label || label.length > 2400) return;
	return { anchor: "passage-" + first + "-" + last + "-" + readingKey(label), label };
}
export function passageRange(body: HTMLElement, anchor: string) {
	const match = ends.exec(anchor);
	if (!match) return;
	const current = findRange(body, match, false);
	if (current || !body.querySelector("[data-prose-tex]")) return current;
	return findRange(body, match, true);
}

function findRange(body: HTMLElement, match: RegExpExecArray, legacy: boolean) {
	const blocks = paragraphs(body, legacy);
	const locate = (n: number, end: boolean) => {
		const block = blocks.get(match[n])?.[Number(match[n + 1])];
		let offset = Number(match[n + 2]);
		if (block)
			for (const text of textNodes(block, legacy)) {
				if (offset < text.length || (end && offset === text.length)) return { text, offset };
				offset -= text.length;
			}
	};
	const start = locate(1, false),
		end = locate(4, true);
	if (!start || !end) return;
	const range = document.createRange();
	range.setStart(start.text, start.offset);
	range.setEnd(end.text, end.offset);
	if (range.collapsed) return;
	const label = legacy ? legacyText(range.cloneContents()) : range.toString();
	if (readingKey(label.trim()) === match[7]) return range;
}

const assets = new WeakMap<HTMLElement, Map<string, HTMLElement>>();
export function assetAnchors(body: HTMLElement) {
	let list = assets.get(body);
	if (list) return list;
	list = new Map();
	const counts = new Map<string, number>();
	let display = 0;
	// Count former math tokens in their old order so existing bookmarks and
	// suffixes still resolve. Only real KaTeX nodes enter the formula index.
	for (const node of body.querySelectorAll<HTMLElement>(".katex, img, [data-prose-tex]")) {
		if (node.closest("pre,.expressive-code,.katex-html,.katex-mathml,.anchor,button")) continue;
		const equation = node.closest<HTMLElement>(".katex-display");
		const target = equation || node;
		let anchor = target.id;
		if (equation) {
			display++;
			anchor ||= "equation-" + display;
		} else {
			const image = node instanceof HTMLImageElement;
			const input = image ? node.getAttribute("src") : node.dataset.proseTex ?? node.querySelector("annotation")?.textContent;
			if (!input) continue;
			const key = (image ? "figure-" : "math-") + readingKey(input);
			const n = (counts.get(key) ?? 0) + 1;
			counts.set(key, n);
			anchor ||= key + (n > 1 ? "-" + n : "");
		}
		if (!target.id && !document.getElementById(anchor)) target.id = anchor;
		if (target.id) list.set(target.id, target);
	}
	assets.set(body, list);
	return list;
}

function resolve(body: HTMLElement, anchor: string) {
	const code = codeTarget(body, anchor);
	if (code) {
		const { block, frame, start, end } = code;
		if (block.matches(".collapsed"))
			frame.querySelector<HTMLButtonElement>(".collapse-toggle-btn")?.click();
		const first = selectCodeLines(frame, start, end);
		if (!first) return;
		for (const details of block.querySelectorAll("details")) {
			if (details.querySelector(".line-picked")) details.open = true;
		}
		return { target: first };
	}
	if (ends.test(anchor)) {
		const range = passageRange(body, anchor);
		const target = range?.startContainer.parentElement?.closest<HTMLElement>(prose);
		if (range && target) return { target, range };
		return;
	}
	const item =
		hashTarget("#" + encodeURIComponent(anchor)) ??
		(/^(?:equation|math|figure)-/.test(anchor) ? assetAnchors(body).get(anchor) : null);
	if (item && body.contains(item)) return { target: item };
}

export function follow(body: HTMLElement, anchor: string, signal: AbortSignal) {
	if (signal.aborted || !body.isConnected) return;
	const { target, range } = resolve(body, anchor) ?? {};
	if (!target) return false;
	const post = body.closest<HTMLElement>("#post-container")!;
	post.dataset.sectionsReady = "";
	for (
		let parent = target.parentElement;
		parent && body.contains(parent);
		parent = parent.parentElement
	) {
		if (parent instanceof HTMLDetailsElement) parent.open = true;
	}
	let highlight: Highlight | undefined;
	if (range && typeof Highlight === "function" && CSS.highlights) {
		highlight = new Highlight(range);
		CSS.highlights.set("reading-jump", highlight);
	} else if (!target.classList.contains("ec-line")) target.classList.add("reading-destination");
	const clean = () => {
		if (highlight && CSS.highlights?.get("reading-jump") === highlight)
			CSS.highlights.delete("reading-jump");
		target.classList.remove("reading-destination");
	};
	signal.addEventListener("abort", clean, { once: true });
	window.setTimeout(() => {
		clean();
		signal.removeEventListener("abort", clean);
	}, 3500);
	if (post.hasAttribute("data-long-article") && !post.hasAttribute("data-blocks-measured"))
		updateFormulaOverflow(body.querySelectorAll(".katex-display"));
	const position = () => {
		if (signal.aborted || !target.isConnected) return;
		if (range) {
			window.scrollBy({
				top: range.getBoundingClientRect().top - innerHeight * 0.33,
				behavior: "instant",
			});
		} else {
			target.scrollIntoView({
				block: target.matches(heading) ? "start" : "center",
				inline: "nearest",
				behavior: "instant",
			});
		}
	};
	position();
	// Correct layout shifts during the initial font swap, until the next gesture.
	const guard = new AbortController();
	const cancel = () => guard.abort();
	signal.addEventListener("abort", cancel, { once: true });
	for (const event of ["pointerdown", "keydown", "wheel", "touchstart", "popstate", "hashchange"])
		window.addEventListener(event, cancel, { signal: guard.signal, passive: true, capture: true });
	requestAnimationFrame(async () => {
		await document.fonts.ready;
		requestAnimationFrame(() => {
			if (!guard.signal.aborted) position();
			cancel();
			signal.removeEventListener("abort", cancel);
		});
	});
	return true;
}
export function goTo(body: HTMLElement, anchor: string) {
	body.dispatchEvent(new CustomEvent("study:jump", { bubbles: true, detail: anchor }));
}
