import { paintCardProgress, readPosition } from "../reading-position";
import type { ReadingEntry } from "./catalog";
import type { Bookmark, PageState } from "./library";

export interface ShelfItem extends PageState {
	entry: ReadingEntry;
	percent: number;
	savedAt: number;
	marks: Bookmark[];
}

// Only the current generated public catalogue is authoritative. A bookmark
// left over from an earlier public version must never re-expose a private post.
export function shelf(catalog: ReadingEntry[], pages: PageState[], marks: Bookmark[]) {
	const states = new Map(pages.map(item => [item.path, item]));
	const list: ShelfItem[] = [];
	for (const entry of catalog) {
		let url: URL;
		try {
			url = new URL(entry.paths[0], location.origin);
		} catch {
			continue;
		}
		if (url.origin !== location.origin || url.search || url.hash) continue;
		const path = url.pathname;
		const state = states.get(path);
		const position = readPosition(path);
		const local = marks.filter(mark => mark.path === path);
		if (!position && !state && !local.length) continue;
		list.push({
			...state,
			path,
			entry,
			marks: local,
			percent: position?.percent ?? 0,
			savedAt: Math.max(state?.visitedAt || 0, position?.savedAt || 0, ...local.map(mark => mark.time)),
		});
	}
	return list.sort((a, b) => b.savedAt - a.savedAt);
}

export function changeProgress(path: string, completed: boolean) {
	if (completed)
		localStorage.setItem(
			"reading:" + path,
			JSON.stringify({ heading: "", ratio: 1, percent: 100, savedAt: Date.now(), manual: true }),
		);
	else localStorage.removeItem("reading:" + path);
	const current = document.querySelector<HTMLElement>("#post-container");
	if (current?.dataset.articleUrl === path) current.dispatchEvent(new CustomEvent("study:progress"));
	paintCardProgress();
	document.dispatchEvent(new CustomEvent("study:progress-change"));
}

function markdownValue(text: string) {
	return text.replace(/[\\`*_{}[\]()#+!|<>~-]/g, "\\$&").replace(/\n/g, "\n> ");
}

export function libraryFile(rows: ShelfItem[], format: "md" | "json") {
	const exported = rows.map(row => ({
		title: row.entry.title,
		url: new URL(row.path, location.origin).href,
		category: row.entry.category,
		tags: row.entry.tags,
		favorite: !!row.favorite,
		later: !!row.later,
		visitedAt: row.visitedAt,
		progress: row.percent,
		marks: row.marks.map(({ type, anchor, time, label, note }) => ({ type, anchor, time, label, note })),
	}));
	if (format === "json") return JSON.stringify({ version: 1, articles: exported }, null, 2);
	const lines = ["# 我的阅读记录", ""];
	for (const row of exported) {
		const labels = [row.favorite && "收藏", row.later && "稍后读", row.progress + "%"]
			.filter(Boolean)
			.join(" · ");
		lines.push("## [" + markdownValue(row.title) + "](<" + row.url + ">)", "", labels, "");
		for (const mark of row.marks) {
			lines.push(
				"[回到原文](<" + row.url + "#" + encodeURIComponent(mark.anchor) + ">)",
				"",
				" > " + markdownValue(mark.label),
				"",
			);
			if (mark.note) lines.push("> 笔记　" + markdownValue(mark.note), "");
		}
	}
	return lines.join("\n");
}

export function downloadLibrary(rows: ShelfItem[], format: "md" | "json") {
	const file = new Blob([libraryFile(rows, format)], {
		type: format === "md" ? "text/markdown;charset=utf-8" : "application/json",
	});
	const link = document.createElement("a");
	link.href = URL.createObjectURL(file);
	link.download = "SevensNight-阅读记录-" + new Date().toISOString().slice(0, 10) + "." + format;
	link.dataset.noSwup = "";
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}
