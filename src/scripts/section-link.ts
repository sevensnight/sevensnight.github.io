export function hashTarget(hash = location.hash): HTMLElement | null {
	if (!hash) return null;
	try {
		return document.getElementById(decodeURIComponent(hash.slice(1)));
	} catch {
		return null;
	}
}

// Native fragment navigation can happen before fonts, line wrapping and
// collapsed previews settle. Only correct the initial jump, never user input.
export function alignLinkedHeading(body: HTMLElement, signal: AbortSignal) {
	const heading = hashTarget();
	if (!heading?.matches("h1,h2,h3,h4,h5,h6") || !body.contains(heading)) return;
	const activity = new AbortController();
	const cancel = () => activity.abort();
	signal.addEventListener("abort", cancel, { once: true });
	for (const type of ["pointerdown", "wheel", "keydown", "touchstart"]) {
		window.addEventListener(type, cancel, {
			signal: activity.signal,
			passive: true,
			capture: true,
		});
	}
	requestAnimationFrame(async () => {
		await document.fonts.ready;
		requestAnimationFrame(() => {
			signal.removeEventListener("abort", cancel);
			if (activity.signal.aborted) return;
			cancel();
			if (!heading.isConnected || hashTarget() !== heading) return;
			const top = heading.getBoundingClientRect().top;
			if (top < 60 || top > 145) {
				heading.scrollIntoView({ block: "start", behavior: "instant" });
			}
		});
	});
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
