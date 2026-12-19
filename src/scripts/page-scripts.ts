/**
 * Swup clones the incoming main from a parsed document. Its scripts are
 * inert. Activate only those scripts, leaving the persistent layout alone.
 * This includes page-specific classic scripts, islands and module entries.
 */
export function activatePageScripts() {
	const container = document.getElementById("swup-container");
	if (!container) return;
	for (const script of container.querySelectorAll<HTMLScriptElement>(
		"script:not([data-swup-ignore-script])",
	)) {
		if (!script.isConnected) continue;
		const live = document.createElement("script");
		for (const { name, value } of script.attributes) {
			live.setAttribute(name, value);
		}
		live.textContent = script.textContent;
		script.replaceWith(live);
	}
}

// Small Astro modules may be inlined and evaluated again on every visit.
// Bundled modules run once per document. Give both
// forms one setup per actual element and release global events on departure.
const registered = new Set<string>();

export function mountOnPage(
	selector: string,
	setup: (signal: AbortSignal) => void,
) {
	if (registered.has(selector)) return;
	registered.add(selector);
	let current: AbortController | undefined;
	function mount() {
		if (current || !document.querySelector(selector)) return;
		current = new AbortController();
		setup(current.signal);
	}
	document.addEventListener("astro:before-swap", () => {
		current?.abort();
		current = undefined;
	});
	document.addEventListener("astro:page-load", mount);
	mount();
}
