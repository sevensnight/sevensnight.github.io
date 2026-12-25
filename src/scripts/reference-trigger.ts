// One delegated handler survives Swup visits. Don't start downloading a panel
// for a pointer crossing a link or for the normal tap-to-navigate gesture.
const candidates = "a[data-preview-post],.post-series a,.markdown-content a[href],#toc a,.floating-toc-item,a[data-toc-id]";
let pending = 0;
let request: AbortController | undefined;
let pane: { pinned: () => boolean; close: () => void } | undefined;

function dismiss() {
	clearTimeout(pending);
	request?.abort();
	request = undefined;
	pane?.close();
	pane = undefined;
}

function open(anchor: HTMLElement, pinned: boolean) {
	let url: URL | null = null;
	try {
		if (anchor instanceof HTMLAnchorElement) url = new URL(anchor.href);
		else if (anchor.dataset.compareUrl) url = new URL(anchor.dataset.compareUrl,location.href);
	} catch {
		return;
	}
	if (url && (url.origin !== location.origin || url.search || url.username || url.password ||
		anchor.hasAttribute("download") || (url.pathname === location.pathname && !url.hash) ||
		/\.(?!html?$)[a-z\d]{2,8}$/i.test(url.pathname))) return;
	if (document.querySelector("#post-container:is([data-encrypted],[data-draft])")) return;
	dismiss();
	const controller = new AbortController();
	request = controller;
	const { signal } = controller;
	const show = async () => {
		try {
			const { openReference } = await import("./reference-panel");
			if (signal.aborted || !anchor.isConnected) return;
			const mounted = await openReference(anchor, url, pinned, dismiss, signal);
			if (!signal.aborted) pane = mounted;
		} catch {
			// A failed optional preview must never consume the underlying link.
			if (!signal.aborted) dismiss();
		}
	};
	if (pinned) void show();
	else {
		// A scroll can move a different link under a stationary cursor and
		// dispatch pointerover. Wait for actual mouse movement on the link.
		anchor.addEventListener("pointermove", () => {
			const top = window.scrollY;
			pending = window.setTimeout(show, 360);
			const onScroll = () => {
				if (window.scrollY === top) return;
				window.removeEventListener("scroll", onScroll);
				if (!pane?.pinned()) dismiss();
			};
			window.addEventListener("scroll", onScroll, { passive: true, signal });
		}, { once: true, passive: true, signal });
		anchor.addEventListener("pointerleave", () => {
			clearTimeout(pending);
			if (!pane) controller.abort();
		}, { once: true, signal });
	}
	return true;
}

document.addEventListener("pointerover", e => {
	if (e.pointerType !== "mouse" || e.buttons || pane?.pinned() || !(e.target instanceof Element)) return;
	const anchor = e.target.closest<HTMLAnchorElement>(candidates);
	if (!anchor || (e.relatedTarget instanceof Node && anchor.contains(e.relatedTarget))) return;
	if (anchor.closest("dialog") || document.querySelector("dialog[open], .fancybox__container")) return;
	open(anchor, false);
}, { passive: true });

document.addEventListener("click", event => {
	if (!(event.target instanceof Element)) return;
	const exact = event.target.closest<HTMLElement>("button[data-compare-url]");
	if (exact) {
		open(exact,true);
		return;
	}
	const button = event.target.closest<HTMLButtonElement>("[data-compare]");
	if (button) {
		if (pane?.pinned()) {
			document.dispatchEvent(new Event("reference:close"));
			dismiss();
		} else open(button, true);
	}
});

document.addEventListener("study:compare", event => {
	const trigger = document.querySelector<HTMLElement>("#post-container [data-compare]");
	if (!trigger || !(event instanceof CustomEvent) || typeof event.detail !== "string") return;
	trigger.dataset.compareUrl = event.detail;
	open(trigger,true);
	delete trigger.dataset.compareUrl;
});

document.addEventListener("keydown", event => {
	if (event.key !== "Enter" || !event.altKey || event.defaultPrevented) return;
	const anchor = event.target;
	if (anchor instanceof HTMLAnchorElement && anchor.matches(candidates) && open(anchor, true)) event.preventDefault();
});

document.addEventListener("swup:visit:start", dismiss);
window.addEventListener("pagehide", dismiss);
