// Only the latest switch may update the document. A skipped view transition
// can still invoke its update callback after the user has switched back.
type ThemeSwitch = { transition: ViewTransition | null; frame: number };
let active: ThemeSwitch | null = null;

declare global {
	interface Window {
		themeOptimizer: { readonly isOptimizing: boolean; destroy: () => void };
	}
}

export function cancelThemeTransition() {
	if (!active) return;
	const previous = active;
	active = null;
	previous.transition?.skipTransition();
	if (previous.frame) cancelAnimationFrame(previous.frame);
	document.documentElement.classList.remove("is-theme-transitioning", "use-view-transition");
}

export function transitionTheme(update: () => void) {
	cancelThemeTransition();
	const root = document.documentElement;
	const current: ThemeSwitch = { transition: null, frame: 0 };
	active = current;
	const apply = () => {
		if (active === current) update();
	};
	const finish = () => {
		if (active !== current) return;
		active = null;
		root.classList.remove("is-theme-transitioning", "use-view-transition");
	};

	root.classList.add("is-theme-transitioning");
	if (document.startViewTransition && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
		root.classList.add("use-view-transition");
		try {
			const transition = document.startViewTransition(apply);
			current.transition = transition;
			// Skipping rejects ready, but finished still resolves after the update.
			transition.ready.catch(() => {});
			transition.finished.then(finish, finish);
			return;
		} catch {
			root.classList.remove("use-view-transition");
		}
	}

	// Give the browser one paint with color transitions suspended. Never
	// hide or remeasure article content while its code theme is changing.
	apply();
	current.frame = requestAnimationFrame(() => {
		if (active === current) current.frame = requestAnimationFrame(finish);
	});
}

// Preserve the public hook used by custom scripts, without DOM observers.
if (typeof window !== "undefined") {
	window.themeOptimizer = {
		get isOptimizing() {
			return active !== null;
		},
		destroy: cancelThemeTransition,
	};
	document.dispatchEvent(new CustomEvent("themeOptimizerReady"));
}
