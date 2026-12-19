// Only the latest switch may update the document. A skipped view transition
// can still invoke its update callback after the user has switched back.
type ThemeSwitch = { transition: ViewTransition | null; frame: number };
type ThemeEffect = "snapshot" | "fade" | "instant";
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
	delete document.documentElement.dataset.themeSwitch;
}

export function transitionTheme(update: () => void) {
	cancelThemeTransition();
	const root = document.documentElement;
	const current: ThemeSwitch = { transition: null, frame: 0 };
	active = current;
	const apply = (effect: ThemeEffect) => {
		if (active !== current) return;
		// Change the palette and suspend hover transitions in one style pass.
		// A temporary class on <html> also invalidates code token selectors.
		root.dataset.themeSwitch = effect;
		update();
	};
	const finish = () => {
		if (active !== current) return;
		active = null;
		delete root.dataset.themeSwitch;
	};

	const motion =
		typeof document.startViewTransition === "function" &&
		!window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	// Even short posts can contain thousands of math and code nodes. Capturing
	// both views would restyle them several times before showing the new theme.
	const article = root.dataset.layoutVariant === "post";
	if (motion && !article) {
		try {
			const transition = document.startViewTransition(() => apply("snapshot"));
			current.transition = transition;
			// Skipping rejects ready, but finished still resolves after the update.
			transition.ready.catch(() => {});
			transition.finished.then(finish, finish);
			return;
		} catch {
			// The browser may decline a capture. Use the non-snapshot path.
		}
	}

	// Give the browser one paint with color transitions suspended. Never
	// hide or remeasure article content while its code theme is changing.
	apply(motion && article ? "fade" : "instant");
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
