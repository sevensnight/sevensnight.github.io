// Code blocks in a published article are fixed. Count duplicates once, even
// when the reader selects lines or searches all blocks many times.
const occurrences = new WeakMap<Element, number>();
export function codeAnchor(block: HTMLElement, start = 1, end = start) {
	const key = block.dataset.codeKey;
	const scope = block.closest(".markdown-content");
	if (!key || !scope || !/^[a-z\d]+$/.test(key)) return "";
	if (!occurrences.has(block)) {
		const counts = new Map<string, number>();
		for (const item of scope.querySelectorAll<HTMLElement>(".expressive-code[data-code-key]")) {
			const id = item.dataset.codeKey!;
			const n = (counts.get(id) || 0) + 1;
			counts.set(id, n);
			occurrences.set(item, n);
		}
	}
	const n = occurrences.get(block) || 1;
	return `code-${key}${n > 1 ? "-" + n : ""}-L${start}${end > start ? "-L" + end : ""}`;
}

export function codeTarget(body: HTMLElement, anchor: string) {
	const location = parseCodeAnchor(anchor);
	if (!location) return;
	const block = body.querySelectorAll<HTMLElement>(`.expressive-code[data-code-key="${location.key}"]`)[
		location.index
	];
	const frame = block?.querySelector<HTMLElement>(".frame");
	if (!frame || !block) return;
	const { start, end } = location;
	const n = Number(block.dataset.codeLineCount);
	if (end > n) return;
	return { block, frame, start, end };
}

export function parseCodeAnchor(hash: string) {
	const parts = /^#?code-([a-z\d]{1,8})(?:-([1-9]\d{0,4}))?-L([1-9]\d{0,6})(?:-L([1-9]\d{0,6}))?$/.exec(
		hash,
	);
	if (!parts) return;
	const [, key, occurrence, first, last] = parts;
	const start = Number(first);
	const end = Number(last || first);
	if (end < start) return;
	return { key, index: Number(occurrence || 1) - 1, start, end };
}

export function publicArticle(element: Element) {
	return element.closest<HTMLElement>(
		"#post-container[data-article-url]:not([data-encrypted],[data-draft]):has([data-study])",
	);
}

export function articleLink(post: HTMLElement, anchor: string) {
	const url = new URL(post.dataset.articleUrl!, location.origin);
	url.hash = anchor;
	return url.href;
}
