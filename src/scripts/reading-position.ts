export interface ReadingPosition {
	heading: string;
	ratio: number;
	percent: number;
	savedAt?: number;
	manual?: boolean;
}

export function readPosition(path: string): ReadingPosition | null {
	try {
		const record = JSON.parse(
			localStorage.getItem("reading:" + path) ?? "null",
		);
		if (
			record &&
			typeof record.heading === "string" &&
			Number.isFinite(record.ratio) &&
			record.ratio >= 0 &&
			record.ratio <= 1 &&
			Number.isInteger(record.percent) &&
			record.percent > 0 &&
			record.percent <= 100
		)
			return record;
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
	return {
		heading: heading?.id ?? "",
		ratio: fraction((marker - top) / Math.max(1, bottom - top)),
		percent: Math.round(progress * 100),
	};
}

export function restorePosition(
	body: HTMLElement,
	headings: HTMLElement[],
	saved: ReadingPosition,
) {
	const { top, height, bottom } = body.getBoundingClientRect();
	const index = headings.findIndex((heading) => heading.id === saved.heading);
	let relative =
		top + ((height - window.innerHeight + marker) * saved.percent) / 100;
	if (index !== -1 || !saved.heading) {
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
