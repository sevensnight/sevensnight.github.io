export function hashTarget(hash = location.hash): HTMLElement | null {
	if (!hash) return null;
	try {
		return document.getElementById(decodeURIComponent(hash.slice(1)));
	} catch {
		return null;
	}
}

// One pending destination per article. Recheck after actual layout changes,
// never in a scroll listener. Input immediately releases the viewport.
const activeJumps = new WeakMap<HTMLElement, () => void>();
export function isAligning(body: HTMLElement) {
	return activeJumps.has(body);
}

export function stabilizeReadingTarget(
	body: HTMLElement,
	signal: AbortSignal,
	correct: () => void,
	smooth = false,
) {
	activeJumps.get(body)?.();
	if (signal.aborted || !body.isConnected) return;
	const guard = new AbortController();
	const options = { signal: guard.signal };
	let frame = 0;
	let last = window.scrollY;
	let still = 0;
	let moving = smooth;
	const cancel = () => {
		if (guard.signal.aborted) return;
		guard.abort();
		clearTimeout(timeout);
		cancelAnimationFrame(frame);
		changes.disconnect();
		signal.removeEventListener("abort", cancel);
		activeJumps.delete(body);
	};
	function settle() {
		frame = 0;
		if (guard.signal.aborted || !body.isConnected) return cancel();
		if (document.documentElement.classList.contains("is-changing")) return;
		if (moving) {
			const y = window.scrollY;
			still = Math.abs(last - y) < 0.5 ? still + 1 : 0;
			last = y;
			if (still < 3) return schedule();
			moving = false;
		}
		correct();
	}
	function schedule() {
		if (!frame && !guard.signal.aborted) frame = requestAnimationFrame(settle);
	}
	const changes = new ResizeObserver(schedule);
	changes.observe(body);
	const post = body.closest("#post-container");
	if (post) changes.observe(post);
	const timeout = window.setTimeout(cancel, 8000);
	activeJumps.set(body, cancel);
	signal.addEventListener("abort", cancel, { once: true });
	document.addEventListener("swup:visit:start", cancel, options);
	for (const type of ["pointerdown", "wheel", "keydown", "touchstart", "popstate"]) {
		window.addEventListener(type, cancel, { ...options, capture: true, passive: true });
	}
	for (const type of ["swup:visit:end", "swup:visit:abort", "codeBlockToggle", "article:measured"]) {
		document.addEventListener(type, schedule, options);
	}
	body.addEventListener("load", schedule, { ...options, capture: true });
	document.fonts.addEventListener("loadingdone", schedule, options);
	void document.fonts.ready.then(schedule);
	schedule();
	return cancel;
}

export function alignLinkedHeading(
	body: HTMLElement,
	signal: AbortSignal,
	clicked?: HTMLElement,
) {
	const heading = clicked ?? hashTarget();
	if (!heading?.matches("h1,h2,h3,h4,h5,h6") || !body.contains(heading)) return;
	return stabilizeReadingTarget(body, signal, () => {
		if (!heading.isConnected || (!clicked && hashTarget() !== heading)) return;
		const top = heading.getBoundingClientRect().top;
		const margin = parseFloat(getComputedStyle(heading).scrollMarginTop) || 88;
		// TOC buttons use an 80px offset, anchors use the heading's CSS margin.
		if (Math.abs(top - margin) > 10)
			heading.scrollIntoView({ block: "start", behavior: "instant" });
	}, !!clicked);
}

// Let Swup finish replacing the article. A same-page hash may instead be
// handled natively. Never append search text to a public URL or edit Markdown.
export function highlightResult(url: string, term: string) {
	const destination = new URL(url, location.href);
	if (!destination.hash) return;
	const controller = new AbortController();
	const { signal } = controller;
	const stop = window.setTimeout(() => controller.abort(), 8000);
	const show = () => {
		if (signal.aborted || location.pathname !== destination.pathname) return;
		const heading = hashTarget(destination.hash);
		if (!heading || !heading.closest(".custom-md")) return;
		window.clearTimeout(stop);
		controller.abort();
		heading.classList.add("search-hit");
		if (
			heading.getBoundingClientRect().top < 0 ||
			heading.getBoundingClientRect().top > innerHeight * 0.7
		) {
			heading.scrollIntoView({ block: "start", behavior: "instant" });
		}
		if (term && "highlights" in CSS && typeof Highlight !== "undefined") {
			const ranges: Range[] = [];
			const keyword = term.toLowerCase();
			let node: Element | null = heading;
			while (node && ranges.length < 12) {
				const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
				for (
					let text = walker.nextNode();
					text && ranges.length < 12;
					text = walker.nextNode()
				) {
					if (
						text.parentElement?.closest("script,style,annotation,.katex-mathml")
					)
						continue;
					const index = text.nodeValue?.toLowerCase().indexOf(keyword) ?? -1;
					if (index < 0 || index + term.length > (text.nodeValue?.length ?? 0))
						continue;
					const range = document.createRange();
					range.setStart(text, index);
					range.setEnd(text, index + term.length);
					ranges.push(range);
				}
				node = node.nextElementSibling;
				if (node?.matches("h1,h2,h3,h4,h5,h6")) break;
			}
			if (ranges.length) {
				const highlight = new Highlight(...ranges);
				CSS.highlights.set("search-hit", highlight);
				setTimeout(() => {
					if (CSS.highlights.get("search-hit") === highlight)
						CSS.highlights.delete("search-hit");
				}, 4000);
			}
		}
		setTimeout(() => heading.classList.remove("search-hit"), 4000);
	};
	const schedule = () =>
		requestAnimationFrame(() => requestAnimationFrame(show));
	document.addEventListener("swup:page:view", schedule, { signal });
	window.addEventListener("hashchange", schedule, { signal });
	if (destination.pathname === location.pathname) schedule();
}
