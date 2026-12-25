import { readingKey } from "../utils/reading-key.mjs";

// Store an identifier and an offset only. Neither the sentence nor the
// contents of a code block need to be kept in localStorage.
type ReadingPoint = { index: number; key: string; y: number; char?: number; row?: number };

export interface ReadingPosition {
	heading: string;
	ratio: number;
	percent: number;
	point?: ReadingPoint;
	byPercent?: boolean;
	savedAt?: number;
	manual?: boolean;
}

function validPoint(p: ReadingPoint) {
	const offset = (n: number) => Number.isSafeInteger(n) && n >= 0 && n < 10_000_000;
	return !!p && typeof p.key === "string" && /^[a-z\d]{1,8}$/.test(p.key) &&
		offset(p.index) && Number.isInteger(p.y) && Math.abs(p.y) < 5000 &&
		(p.char === undefined || offset(p.char)) && (p.row === undefined || offset(p.row));
}

export function parsePosition(input: unknown): ReadingPosition | null {
	if (!input || typeof input !== "object") return null;
	const data = input as ReadingPosition;
	const { heading, ratio, percent, point, savedAt, manual } = data;
	if (typeof heading !== "string" || heading.length > 1024 || !Number.isFinite(ratio) ||
		ratio < 0 || ratio > 1 || !Number.isInteger(percent) || percent < 1 || percent > 100)
		return null;
	const position: ReadingPosition = { heading, ratio, percent };
	if (point && validPoint(point)) {
		const { index, key, y, char, row } = point;
		position.point = { index, key, y, char, row };
	}
	if (savedAt && Number.isSafeInteger(savedAt) && savedAt > 0) position.savedAt = savedAt;
	if (manual === true) position.manual = true;
	if (data.byPercent === true) position.byPercent = true;
	return position;
}

export function readPosition(path: string): ReadingPosition | null {
	try {
		return parsePosition(JSON.parse(localStorage.getItem("reading:" + path) ?? "null"));
	} catch {
		/* storage may be unavailable */
	}
	return null;
}

// Resolve from the site's current public list instead of enumerating browser
// storage. Old, deleted and now-private entries must not resurface here.
export function unfinishedPosts<T extends { canResume: boolean; url?: string }>(
	posts: T[],
	origin: string,
) {
	return posts.flatMap((post) => {
		if (!post.canResume || !post.url) return [];
		let url: URL;
		try {
			url = new URL(post.url, origin);
		} catch {
			return [];
		}
		if (url.origin !== origin) return [];
		const path = url.pathname;
		const saved = readPosition(path);
		if (!saved || saved.percent === 100) return [];
		const stamp = saved.savedAt ?? 0;
		const savedAt = Number.isSafeInteger(stamp) && stamp > 0 ? stamp : 0;
		return [{ post, path, percent: saved.percent, savedAt }];
	}).sort((a, b) => b.savedAt - a.savedAt);
}

// One explicit click applies to the next visit in this tab only. Do not put
// a reader's position in a shared URL, the browser history or analytics.
const intentKey = "blog:continue-once";

export function requestResume(path: string) {
	try {
		sessionStorage.setItem(intentKey, JSON.stringify({ path, time: Date.now() }));
	} catch {
		// The article still offers its regular resume prompt.
	}
}

export function takeResumeRequest(path: string) {
	try {
		const raw = sessionStorage.getItem(intentKey);
		if (!raw) return false;
		sessionStorage.removeItem(intentKey);
		const request = JSON.parse(raw);
		const age = Date.now() - request?.time;
		return request?.path === path && age >= 0 && age < 30_000;
	} catch {
		return false;
	}
}

// Headings are ordered. Read only the handful of rectangles needed for the
// current section, so images, font changes and expanded code need no rescan.
export function currentHeading(items: ArrayLike<Element>, offset: number) {
	let start = 0;
	let end = items.length;
	while (start < end) {
		const middle = (start + end) >>> 1;
		if (items[middle].getBoundingClientRect().top <= offset) start = middle + 1;
		else end = middle;
	}
	return start - 1;
}

const marker = 88;
const fraction = (value: number) => Math.min(1, Math.max(0, value));

const checkpoints = new WeakMap<HTMLElement, HTMLElement[]>();
const prose = "p,li,td,th,h1,h2,h3,h4,h5,h6,.katex-display,img,.expressive-code[data-code-key]";
function blocks(body: HTMLElement) {
	let list = checkpoints.get(body);
	if (!list) {
		list = [...body.querySelectorAll<HTMLElement>(prose)].filter(el =>
			!el.closest("button,pre,.katex,.anchor,.table-tools,[hidden],aside.code-notes"));
		checkpoints.set(body, list);
	}
	return list;
}

function blockKey(el: HTMLElement) {
	return el.dataset.codeKey || readingKey(el.getAttribute("src") || el.textContent || "");
}

// Only inspect the visible paragraph, and only when scrolling has stopped.
// Ranges stay useful inside the settings modal where caret hit testing cannot
// reach the text behind it. The offset is in UTF-16 units, like DOM Range.
function textLine(el: HTMLElement, offset?: number) {
	const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	const range = document.createRange();
	let start = 0;
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		if (node.parentElement?.closest("button,pre,.katex,.anchor,[hidden]")) continue;
		const length = (node as Text).length;
		if (!length) continue;
		const rect = (i: number) => {
			range.setStart(node!, i);
			range.setEnd(node!, i + 1);
			return range.getBoundingClientRect();
		};
		if (offset !== undefined) {
			if (offset < start + length) return { char: offset, y: rect(offset - start).top };
		} else if (rect(length - 1).bottom > marker) {
			let lo = 0, hi = length - 1;
			while (lo < hi) {
				const mid = (lo + hi) >>> 1;
				if (rect(mid).bottom > marker) hi = mid;
				else lo = mid + 1;
			}
			return { char: start + lo, y: rect(lo).top };
		}
		start += length;
	}
}

function capturePoint(body: HTMLElement): ReadingPoint | undefined {
	const list = blocks(body);
	const index = Math.max(0, currentHeading(list, marker));
	const el = list[index];
	if (!el || !el.isConnected) return;
	const box = el.getBoundingClientRect();
	if (box.bottom < marker - 60 || box.top > marker + 80 || box.height < 1) return;
	const p: ReadingPoint = { key: blockKey(el), index, y: Math.round(box.top) };
	if (el.dataset.codeKey) {
		const rows = el.querySelectorAll("pre .ec-line");
		const row = currentHeading(rows, marker);
		if (row >= 0) {
			p.row = row;
			p.y = Math.round(rows[row].getBoundingClientRect().top);
		}
	} else if (box.height > 40 && el.matches("p,li,td,th")) {
		const line = textLine(el);
		if (line && Math.abs(line.y - marker) < 55) {
			p.char = line.char;
			p.y = Math.round(line.y);
		}
	}
	if (validPoint(p)) return p;
}

function resolvePoint(body: HTMLElement, p: ReadingPoint) {
	const list = blocks(body);
	let el = list[p.index];
	if (!el || blockKey(el) !== p.key) {
		// A new paragraph may have been inserted since the last visit.
		const found = list.find(item => blockKey(item) === p.key);
		if (!found) return;
		el = found;
	}
	if (!el.isConnected) return;
	if (p.row !== undefined && el.dataset.codeKey) {
		const preview = parseInt(el.style.getPropertyValue("--code-collapse-preview-lines"), 10);
		if (p.row >= preview && el.classList.contains("collapsed"))
			el.querySelector<HTMLButtonElement>(".collapse-toggle-btn")?.click();
		const row = el.querySelectorAll("pre .ec-line")[p.row];
		if (row) return row.getBoundingClientRect().top - p.y;
	}
	if (p.char !== undefined) {
		const line = textLine(el, p.char);
		if (line) return line.y - p.y;
	}
	return el.getBoundingClientRect().top - p.y;
}

export function measurePosition(
	body: HTMLElement,
	headings: HTMLElement[],
): ReadingPosition {
	const bounds = body.getBoundingClientRect();
	const index = currentHeading(headings, marker);
	const heading = headings[index];
	const top = heading?.getBoundingClientRect().top ?? bounds.top;
	const bottom =
		headings[index + 1]?.getBoundingClientRect().top ?? bounds.bottom;
	const length = bounds.height - window.innerHeight + marker;
	const progress = length > 0 ? fraction((marker - bounds.top) / length) : 0;
	const position: ReadingPosition = {
		heading: heading?.id ?? "",
		ratio: fraction((marker - top) / Math.max(1, bottom - top)),
		percent: Math.round(progress * 100),
	};
	if (body.ownerDocument && bounds.top < marker && bounds.bottom > marker) {
		const point = capturePoint(body);
		if (point) position.point = point;
	}
	return position;
}

export function restorePosition(
	body: HTMLElement,
	headings: HTMLElement[],
	saved: ReadingPosition,
) {
	const offset = saved.point && validPoint(saved.point) ? resolvePoint(body, saved.point) : undefined;
	if (offset !== undefined) {
		if (Math.abs(offset) > 1) window.scrollTo({ top: Math.max(0, window.scrollY + offset), behavior: "instant" });
		return saved.point;
	}
	const { top, height, bottom } = body.getBoundingClientRect();
	const index = headings.findIndex((heading) => heading.id === saved.heading);
	let relative =
		top + ((height - window.innerHeight + marker) * saved.percent) / 100;
	if (!saved.byPercent && (index !== -1 || !saved.heading)) {
		const start = headings[index]?.getBoundingClientRect().top ?? top;
		const end = headings[index + 1]?.getBoundingClientRect().top ?? bottom;
		relative = start + (end - start) * saved.ratio;
	}
	window.scrollTo({
		top: Math.max(0, window.scrollY + relative - marker),
		behavior: "instant",
	});
}

export function paintCardProgress() {
	for (const progress of document.querySelectorAll<HTMLProgressElement>(
		"progress[data-post-progress]",
	)) {
		const path = new URL(progress.dataset.postProgress!, location.href)
			.pathname;
		const saved = readPosition(path);
		progress.hidden = !saved;
		const label = progress.previousElementSibling;
		if (label?.hasAttribute("data-series-progress")) {
			label.textContent = !saved ? "" : saved.percent === 100 ? "已读完" : saved.percent + "%";
		}
		if (!saved) continue;
		progress.value = saved.percent;
		progress.title =
			saved.percent === 100 ? "已读完" : "上次读到 " + saved.percent + "%";
		progress.setAttribute("aria-label", progress.title);
	}
	for (const series of document.querySelectorAll(".post-series")) {
		const label = series.querySelector(".series-read");
		const finished = series.querySelectorAll('progress[value="100"]:not([hidden])').length;
		if (label) label.textContent = finished ? "已读完 " + finished + " 篇" : "";
	}
}
