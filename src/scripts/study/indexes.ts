import { codeAnchor } from "../../utils/reading-anchor";
import { headingText, assetAnchors } from "./locations";
import type { MarkType } from "./library";

export type Category = Exclude<MarkType, "passage">;
export interface Entry {
	type: Category;
	anchor: string;
	label: string;
	hint: string;
	element: HTMLElement;
	thumbnail?: string;
	copy?: string;
	search: string;
}

const cache = new WeakMap<HTMLElement, ReturnType<typeof createIndexes>>();
const text = (value: string) => value.replace(/\s+/g, " ").trim();
export function indexes(body: HTMLElement) {
	if (!cache.has(body)) cache.set(body, createIndexes(body));
	return cache.get(body)!;
}

function createIndexes(body: HTMLElement) {
	const result: Record<Category, Entry[]> = { heading: [], formula: [], code: [], image: [] };
	const blocks = new Map<HTMLElement, string>();
	const headings = "h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]";
	const items = body.querySelectorAll<HTMLElement>(
		headings + ",.expressive-code,.katex-display,.katex,img",
	);
	const anchors = assetAnchors(body);
	let chapter = "开篇";
	for (const el of items) {
		if (el.matches(headings)) {
			chapter = headingText(el) || "未命名章节";
			result.heading.push({
				type: "heading",
				anchor: el.id,
				label: chapter,
				hint: "H" + el.tagName[1],
				element: el,
				search: chapter,
			});
		} else if (el.matches(".expressive-code")) {
			const frame = el.querySelector<HTMLElement>(".frame");
			const lang = frame?.dataset.language || el.querySelector("pre")?.dataset.language || "text";
			const n = Number(el.dataset.codeLineCount) || el.querySelectorAll(".ec-line").length;
			const name = frame?.querySelector("figcaption .title")?.textContent?.trim();
			const label = (name || lang.toUpperCase()) + " · " + n + " 行";
			const anchor = codeAnchor(el);
			if (!anchor) continue;
			result.code.push({
				type: "code",
				label,
				anchor,
				hint: chapter,
				element: el,
				search: label + " " + chapter + " " + lang,
			});
			blocks.set(el, lang);
		} else if (anchors.has(el.id)) {
			if (el instanceof HTMLImageElement) {
				const caption = el.closest("figure")?.querySelector("figcaption")?.textContent;
				const label = el.alt || caption || "图片 " + (result.image.length + 1);
				const source = el.currentSrc || el.src;
				let thumbnail: string | undefined;
				try {
					const url = new URL(source, location.href);
					if (url.origin === location.origin && url.protocol === location.protocol) thumbnail = url.href;
				} catch {
					/* broken image still has a location */
				}
				result.image.push({
					type: "image",
					anchor: el.id,
					label,
					hint: chapter,
					element: el,
					thumbnail,
					search: label + " " + chapter,
				});
			} else {
				const latex =
					el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() ?? "";
				if (!latex) continue;
				const index = el.matches(".katex-display")
					? "公式 " + (el.dataset.number || el.id.slice(9))
					: "行内公式";
				result.formula.push({
					type: "formula",
					anchor: el.id,
					label: latex,
					copy: latex,
					hint: index + " · " + chapter,
					element: el,
					search: index + " " + chapter + " " + latex + " " + el.id,
				});
			}
		}
	}

	// Build the across-block text cache only on the first code search. Merely
	// opening the index should never read every highlighted token in a long post.
	const lines = new Map<HTMLElement, string[]>();
	function filter(type: Category, input: string) {
		const term = input.trim().toLowerCase();
		if (!term) return result[type];
		const hits: Entry[] = [];
		for (const entry of result[type]) {
			if (type === "formula" && /^\d+$/.test(term)) {
				if (entry.anchor === "equation-" + term) hits.push(entry);
				continue;
			}
			if (entry.search.toLowerCase().includes(term)) {
				hits.push(entry);
				continue;
			}
			if (type !== "code") continue;
			const block = entry.element;
			if (!lines.has(block))
				lines.set(
					block,
					[...block.querySelectorAll("pre .ec-line")].map(
						row => row.querySelector(".code")?.textContent || "",
					),
				);
			const lang = blocks.get(block)!;
			for (const [i, line] of lines.get(block)!.entries()) {
				const at = line.toLowerCase().indexOf(term);
				if (at < 0) continue;
				const from = Math.max(0, at - 40);
				const short = (from ? "…" : "") + text(line.slice(from, from + 160));
				hits.push({
					...entry,
					label: short,
					anchor: entry.anchor.slice(0, -1) + (i + 1),
					hint: lang.toUpperCase() + " · 第 " + (i + 1) + " 行 · " + entry.hint,
				});
			}
		}
		return hits;
	}
	return { items: result, filter };
}
