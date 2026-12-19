export function hashTarget(hash = location.hash): HTMLElement | null {
	if (!hash) return null;
	try {
		return document.getElementById(decodeURIComponent(hash.slice(1)));
	} catch {
		return null;
	}
}

// A jump started before web fonts arrive uses the fallback font's line
// breaks. Let the browser finish scrolling before checking the destination.
export function alignLinkedHeading(
	body: HTMLElement,
	signal: AbortSignal,
	clicked?: HTMLElement,
) {
	const heading = clicked ?? hashTarget();
	if (signal.aborted || !heading?.matches("h1,h2,h3,h4,h5,h6") || !body.contains(heading)) return;
	const activity = new AbortController();
	let frame = 0;
	const cancel = () => {
		activity.abort();
		cancelAnimationFrame(frame);
		signal.removeEventListener("abort", cancel);
	};
	signal.addEventListener("abort", cancel, { once: true });
	document.addEventListener("swup:visit:start", cancel, { signal: activity.signal });
	for (const type of ["pointerdown", "wheel", "keydown", "touchstart", "popstate"]) {
		window.addEventListener(type, cancel, {
			signal: activity.signal,
			passive: true,
			capture: true,
		});
	}
	frame = requestAnimationFrame(async () => {
		await document.fonts.ready;
		if (activity.signal.aborted) return;
		let previous = window.scrollY;
		let still = 0;
		const settle = () => {
			// Also works when reduced motion or an already-visible destination
			// means no scrollend event is dispatched.
			const y = window.scrollY;
			still = previous === y ? still + 1 : 0;
			previous = y;
			if (clicked && still < 2) {
				frame = requestAnimationFrame(settle);
				return;
			}
			cancel();
			if (!heading.isConnected || (!clicked && hashTarget() !== heading)) return;
			const top = heading.getBoundingClientRect().top;
			if (top < 60 || top > 145) {
				heading.scrollIntoView({ block: "start", behavior: "instant" });
			}
		};
		frame = requestAnimationFrame(settle);
	});
	return cancel;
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
