import { articleLink, publicArticle } from "../../utils/reading-anchor";
import { showArticleDialog } from "../article-dialog";
import { copyText } from "../clipboard";
import { readPosition, requestResume } from "../reading-position";
import { catalog, type ReadingEntry } from "./catalog";
import { indexes, type Category, type Entry } from "./indexes";
import {
	bookmark,
	changePage,
	readLibrary,
	type Bookmark,
	type MarkType,
	type PageState,
} from "./library";
import { goTo } from "./locations";
import { editMark, labels, removeMark, storageError } from "./notes";
import { changeProgress, downloadLibrary, shelf, type ShelfItem } from "./shelf";

const escapeHTML = (value: string) =>
	value.replace(
		/[&<>"']/g,
		c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
	);
const categories: Category[] = ["heading", "formula", "code", "image"];
const symbols: Record<MarkType | "article", string> = {
	article: "M6 3h10a2 2 0 0 1 2 2v16l-6-4-6 4V3ZM9 8h6m-6 4h4",
	passage: "M4 16l2 2 3-1L20 6l-3-3L6 14zM4 21h16",
	heading: "M9 3 6 21M18 3l-3 18M4 9h17M3 15h17",
	code: "M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16",
	formula: "M4 7h16M11 7C11 12 10 15 8 18M16 7v8q0 4 4 2",
	image: "M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l5-5 4 4 4-5 5 6M8 8h.01",
};
const names: Record<string, string> = { library: "书架", marks: "笔记", ...labels };
const hints: Record<string, string> = {
	library: "搜索文章、标签或分类",
	marks: "搜索摘录、笔记或文章",
	heading: "搜索章节标题",
	formula: "搜索 LaTeX 或输入公式编号",
	code: "输入函数名、语言或代码片段",
	image: "搜索图注和所在章节",
};
const filters: Record<string, string> = {
	all: "全部",
	favorite: "收藏",
	later: "稍后读",
	reading: "在读",
	finished: "读完",
	history: "历史",
};
const time = (date: number) =>
	date ? new Date(date).toLocaleDateString("zh-CN", { month: "short", day: "numeric" }) : "";
const button = (action: string, title: string, active?: boolean) =>
	`<button type="button" data-sdo="${action}"${active === undefined ? "" : ` aria-pressed="${active}"`}>${title}</button>`;
function select(name: string, title: string, values: string[][], current: string) {
	return `<label class="study-select"><select aria-label="${title}" data-filter="${name}"><option value="">${title}</option>${values
		.map(
			([key, value]) =>
				`<option value="${escapeHTML(key)}" ${key === current ? "selected" : ""}>${escapeHTML(value)}</option>`,
		)
		.join("")}</select></label>`;
}
const optionList = (items: string[]) =>
	[...new Set(items.filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh")).map(s => [s, s]);

type RecordRow = { mark: Bookmark; page: ShelfItem };
type Row = RecordRow | Entry | ShelfItem;

export async function showStudy(request: string, body?: HTMLElement) {
	if (document.querySelector(".study-panel[open]")) return;
	const post = body && publicArticle(body);
	if (body && (!post || !body.isConnected)) return;
	const path = post?.dataset.articleUrl;
	const dialog = document.createElement("dialog");
	dialog.className = "article-dialog study-panel";
	dialog.setAttribute("aria-labelledby", "study-title");
	dialog.dataset.pagefindIgnore = "";
	const controller = new AbortController();
	const { signal } = controller;
	const close = () => dialog.close();
	const tabs = ["library", "marks", ...(body ? categories : [])];
	const isIndex = () => categories.includes(tab as Category);
	let tab = tabs.includes(request) ? request : body ? "heading" : "library";
	let term = "",
		group = "all",
		limit = 32,
		queryTimer = 0;
	let pages: PageState[] = [],
		marks: Bookmark[] = [],
		entries: ReadingEntry[] | undefined;
	let rows: Row[] = [],
		library: ShelfItem[] = [];
	let index: ReturnType<typeof indexes> | undefined,
		generation = 0;
	const picked: Record<string, string> = { category: "", tag: "", article: "" };
	let storeReady = true;
	dialog.innerHTML = `<header><h2 id="study-title">阅读中心</h2>
		<div class="study-quick"></div><button type="button" aria-label="关闭阅读中心" data-sdo="close" class="study-x">
		<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M6 18 18 6"/></svg></button></header>
		<nav aria-label="阅读中心选项">${tabs.map(item => `<button type="button" data-tab="${item}">${names[item]}<span></span></button>`).join("")}</nav>
		<div class="study-filters"><input type="search" autocomplete="off" aria-label="搜索阅读中心" autofocus><div class="study-selectors"></div></div>
		<div class="study-modes"></div><p class="study-info" role="status"></p>
		<div class="study-results" tabindex="-1"></div>
		<footer><span></span>${button("data", "数据管理")}<div class="study-export"><span>导出全部</span>${button("md", "Markdown")}${button("json", "JSON")}</div></footer>`;
	const get = <T extends HTMLElement = HTMLElement>(selector: string) =>
		dialog.querySelector<T>(selector)!;
	const list = get(".study-results"),
		info = get(".study-info");
	const search = get<HTMLInputElement>("input[type=search]");
	const here = get(".study-quick"),
		selectors = get(".study-selectors"),
		modes = get(".study-modes");
	const fail = (text = storageError) => {
		info.textContent = text;
	};
	dialog.addEventListener(
		"close",
		() => {
			controller.abort();
			clearTimeout(queryTimer);
			dialog.remove();
		},
		{ once: true },
	);
	document.addEventListener("swup:visit:start", close, { signal, once: true });
	document.body.append(dialog);
	showArticleDialog(dialog);
	function quick() {
		if (!path || !storeReady) {
			here.hidden = true;
			return;
		}
		const state = pages.find(page => page.path === path);
		const finished = readPosition(path)?.percent === 100;
		here.innerHTML =
			button("favorite", state?.favorite ? "已收藏" : "收藏本文", !!state?.favorite) +
			button("later", state?.later ? "已加入稍后读" : "稍后读", !!state?.later) +
			button("finished", finished ? "已读完" : "标为读完", finished);
	}
	function updateNav() {
		get("h2").textContent = isIndex() ? "本文索引" : "阅读中心";
		for (const el of dialog.querySelectorAll<HTMLButtonElement>("button[data-tab]")) {
			const key = el.dataset.tab!;
			el.setAttribute("aria-pressed", String(key === tab));
			el.querySelector("span")!.textContent =
				index && categories.includes(key as Category) ? String(index.items[key as Category].length) : "";
		}
		search.placeholder = hints[tab];
		quick();
		modes.hidden = tab !== "library";
		modes.innerHTML =
			tab === "library"
				? Object.entries(filters)
						.map(([key, label]) => button("mode-" + key, label, key === group))
						.join("")
				: "";
		selectors.hidden = isIndex();
		selectors.innerHTML = isIndex()
			? ""
			: (tab === "marks"
					? select(
							"article",
							"全部文章",
							library.filter(item => item.marks.length).map(item => [item.path, item.entry.title]),
							picked.article,
						)
					: "") +
				select(
					"category",
					"全部分类",
					optionList(library.map(item => item.entry.category || "")),
					picked.category,
				) +
				select("tag", "全部标签", optionList(library.flatMap(item => item.entry.tags || [])), picked.tag);
		get("footer div").hidden = isIndex() || !library.length;
		get('[data-sdo="data"]').hidden = isIndex();
	}
	function filterRows(): Row[] {
		if (isIndex()) return index!.filter(tab as Category, term);
		const candidates = library.filter(
			({ entry }) =>
				(!picked.category || entry.category === picked.category) &&
				(!picked.tag || entry.tags?.includes(picked.tag)),
		);
		const includes = (...values: string[]) => !term || values.join(" ").toLowerCase().includes(term);
		if (tab === "marks") {
			return candidates
				.flatMap(page =>
					!picked.article || picked.article === page.path
						? page.marks
								.filter(mark => includes(page.entry.title, mark.label, mark.note, labels[mark.type]))
								.map(mark => ({ mark, page }))
						: [],
				)
				.sort((a, b) => b.mark.time - a.mark.time);
		}
		return candidates.filter(item => {
			if (!includes(item.entry.title, item.entry.category || "", ...(item.entry.tags || [])))
				return false;
			switch (group) {
				case "history":
					return item.visitedAt || item.percent;
				case "favorite":
					return item.favorite;
				case "later":
					return item.later;
				case "finished":
					return item.percent === 100;
				case "reading":
					return item.percent > 0 && item.percent < 100;
				default:
					return true;
			}
		});
	}
	function location(url: string, title: string, sub: string, tail = "", thumb = "") {
		return `<a href="${escapeHTML(url)}" class="study-open">${thumb ? `<img src="${escapeHTML(thumb)}" alt="" loading="lazy" decoding="async">` : ""}
			<span><small>${escapeHTML(sub)}</small><strong>${escapeHTML(title)}</strong>${tail ? `<em>${escapeHTML(tail)}</em>` : ""}</span></a>`;
	}
	function renderRow(row: Row, i: number) {
		let start = "",
			tools = "";
		if ("element" in row) {
			const selected = marks.some(m => m.path === path && m.anchor === row.anchor);
			start = location(articleLink(post!, row.anchor), row.label, row.hint, "", row.thumbnail);
			tools =
				(row.copy ? button("copy", "复制 LaTeX") : "") +
				button("bookmark", selected ? "已收藏" : "收藏", selected) +
				button("compare", "对照");
		} else if ("mark" in row) {
			const { mark, page } = row;
			const link = page.path + "#" + encodeURIComponent(mark.anchor);
			start = location(link, mark.label, labels[mark.type] + " · " + page.entry.title, mark.note);
			tools = button("edit", "编辑") + button("delete", "删除");
		} else {
			const status =
				row.percent === 100 ? "已读完" : row.percent ? "继续阅读 " + row.percent + "%" : "未记录进度";
			const hint = [row.entry.category, time(row.savedAt), status].filter(Boolean).join(" · ");
			start = location(
				row.path,
				row.entry.title,
				hint,
				row.marks.length ? row.marks.length + " 条标记" : "",
			);
			tools =
				button("favorite", row.favorite ? "已收藏" : "收藏", !!row.favorite) +
				button("later", row.later ? "已加入稍后读" : "稍后读", !!row.later) +
				button("finished", row.percent === 100 ? "重读" : "读完") +
				(row.visitedAt || row.percent ? button("forget", "移除历史") : "");
		}
		const kind = "element" in row ? row.type : "mark" in row ? row.mark.type : "article";
		const symbol = `<svg class="study-symbol" aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"
			stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${symbols[kind]}"/></svg>`;
		return `<div class="study-row" data-row="${i}">${symbol}${start}<div class="study-options">${tools}</div></div>`;
	}
	function draw(reset = true) {
		if (signal.aborted) return;
		if (reset) {
			limit = 32;
			list.scrollTop = 0;
		}
		rows = filterRows();
		const visible = rows.slice(0, limit);
		list.innerHTML =
			visible.map(renderRow).join("") +
			(rows.length > limit ? button("more", "显示更多") : "") +
			(!rows.length
				? `<div class="study-empty">${
						term
							? "没有找到匹配项"
							: isIndex()
								? "本文没有可列出的" + names[tab]
								: tab === "marks"
									? "选中正文划线，或在索引里收藏一个位置。"
									: "暂时没有符合条件的阅读记录。"
					}</div>`
				: "");
		get("footer span").textContent =
			rows.length + " 项 · " + (isIndex() ? "选择条目定位原文" : "仅此浏览器");
		info.textContent = storeReady ? "" : storageError;
	}

	async function load(reset = true) {
		const stamp = ++generation;
		if (reset) {
			term = "";
			search.value = "";
		}
		info.textContent = "正在整理…";
		try {
			const data = await readLibrary().catch(() => {
				storeReady = false;
				return { pages: [], marks: [] };
			});
			if (signal.aborted || stamp !== generation) return;
			pages = data.pages;
			marks = data.marks;
			if (body && isIndex()) {
				index ??= indexes(body);
				if (request === "index" && !index.items[tab as Category].length)
					tab = categories.find(type => index!.items[type].length > 0) || "heading";
				request = "";
			} else {
				entries ??= await catalog(signal);
				if (signal.aborted || stamp !== generation) return;
				library = shelf(entries, pages, marks);
				if (!library.some(item => item.path === picked.article && item.marks.length)) picked.article = "";
			}
			updateNav();
			draw(reset);
		} catch {
			if (signal.aborted || stamp !== generation) return;
			updateNav();
			fail("暂时无法读取公开文章目录。请重新打开阅读中心。");
			list.replaceChildren();
		}
	}
	function visit(row: Row, event: MouseEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return;
		const destination = "element" in row ? path : "mark" in row ? row.page.path : row.path;
		const anchor = "element" in row ? row.anchor : "mark" in row ? row.mark.anchor : "";
		close();
		if (body && path && destination === path) {
			event.preventDefault();
			event.stopPropagation();
			if (anchor) goTo(body, anchor);
			else {
				const saved = readPosition(path);
				if (saved && saved.percent < 100) {
					post?.dispatchEvent(new Event("study:resume"));
				} else window.scrollTo({ top: 0, behavior: "instant" });
			}
		} else if (!anchor && destination) requestResume(destination);
	}
	async function command(key: string, button: HTMLButtonElement, row?: Row) {
		if (key === "close") return close();
		if (key === "data") {
			entries ??= await catalog(signal);
			const { showReaderData } = await import("./data-panel");
			if (!signal.aborted) await showReaderData(entries, signal, () => load(false));
			return;
		}
		if (key === "more") {
			limit += 32;
			return draw(false);
		}
		if (key.startsWith("mode-")) {
			group = key.slice(5);
			updateNav();
			return draw();
		}
		if (key === "json" || key === "md") return downloadLibrary(library, key);
		if (row && "element" in row) {
			if (key === "copy" && row.copy) return copyText(button, row.copy);
			if (key === "compare") {
				close();
				document.dispatchEvent(
					new CustomEvent("study:compare", { detail: "#" + encodeURIComponent(row.anchor) }),
				);
				return;
			}
			if (key === "bookmark") {
				if (await editMark(bookmark(path!, row.type, row.anchor, row.label), false)) await load(false);
			}
			return;
		}
		if (row && "mark" in row) {
			if (await (key === "delete" ? removeMark(row.mark) : editMark(row.mark))) await load(false);
			return;
		}
		const url = row?.path ?? path;
		if (!url) return;
		const state = pages.find(item => item.path === url);
		switch (key) {
			case "favorite":
				await changePage(url, { favorite: !state?.favorite });
				break;
			case "later":
				await changePage(url, { later: !state?.later });
				break;
			case "finished":
				changeProgress(url, readPosition(url)?.percent !== 100);
				break;
			case "forget":
				if (!confirm("移除此文的浏览历史和阅读进度？收藏和笔记会保留。")) return;
				await changePage(url, { visitedAt: undefined });
				changeProgress(url, false);
				break;
			default:
				return;
		}
		await load(false);
	}
	dialog.addEventListener("click", event => {
		if (event.target === dialog) {
			close();
			return;
		}
		const el = event.target as Element;
		const rowId = el.closest<HTMLElement>("[data-row]")?.dataset.row;
		const row = rowId == null ? undefined : rows[Number(rowId)];
		if (row && el.closest("a.study-open")) {
			visit(row, event);
			return;
		}
		const button = el.closest<HTMLButtonElement>("button");
		if (!button) return;
		if (button.dataset.tab) {
			tab = button.dataset.tab;
			clearTimeout(queryTimer);
			list.replaceChildren();
			void load();
		} else if (button.dataset.sdo) {
			void command(button.dataset.sdo, button, row).catch(() => fail());
		}
	});
	search.oninput = () => {
		clearTimeout(queryTimer);
		queryTimer = window.setTimeout(() => {
			term = search.value.trim().toLowerCase();
			if (!isIndex() || index) draw();
		}, 90);
	};
	selectors.onchange = event => {
		const target = event.target as HTMLSelectElement;
		picked[target.dataset.filter!] = target.value;
		draw();
	};
	await load();
}
