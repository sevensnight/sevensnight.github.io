import "./code-collapse.js";
import { showArticleDialog } from "./article-dialog";
import { alignLinkedHeading } from "./section-link";
import {
	measurePosition,
	readPosition,
	restorePosition,
} from "./reading-position";

const root = document.documentElement;
const prefKey = "blog:reading-settings";
let dispose: (() => void) | undefined;

function mountReader(post: HTMLElement) {
	const grid = post.closest<HTMLElement>("#main-grid");
	const dialog = post.querySelector<HTMLDialogElement>("#reading-prefs")!;
	const toolbar = document.getElementById("reading-strip")!;
	const meter = document.getElementById("reading-meter")!;
	const prompt = post.querySelector<HTMLElement>(".reading-resume")!;
	const path = post.dataset.articleUrl!;
	const locked = post.hasAttribute("data-encrypted");
	const controller = new AbortController();
	const { signal } = controller;
	const inputs = [...dialog.querySelectorAll("input")];
	const values: Record<string, number | boolean> = {};
	let body: HTMLElement | null = null;
	let headings: HTMLElement[] = [];
	let focus = false;
	let seenScroll = false;
	// Swup can still be scrolling back to the top when the new DOM appears.
	// Treat only scroll events after the transition as reading activity.
	let paused = root.classList.contains("is-changing");
	let prior = !locked && !location.hash ? readPosition(path) : null;
	let frame = 0;
	let timer = 0;
	let lastY = window.scrollY;
	root.dataset.reader = "";

	function apply(save = true) {
		for (const field of inputs) {
			const name = field.name;
			const value =
				field.type === "checkbox" ? field.checked : field.valueAsNumber;
			values[name] = value;
			const output = dialog.querySelector<HTMLOutputElement>(
				`[data-value="${name}"]`,
			);
			if (output)
				output.value =
					String(value) +
					(name === "width" ? "px" : name === "leading" ? "" : "%");
		}
		// CSS already supplies the default sizes. Avoid invalidating every
		// descendant of an article when there is no saved override.
		if (
			save ||
			inputs.some(
				(field) => field.type === "range" && field.value !== field.defaultValue,
			)
		) {
			post.style.setProperty("--reader-size", Number(values.size) / 100 + "rem");
			post.style.setProperty("--reader-leading", String(values.leading));
			post.style.setProperty(
				"--reader-code",
				(Number(values.code) / 100) * 0.875 + "rem",
			);
			grid?.style.setProperty("--reader-width", values.width + "px");
		}
		root.toggleAttribute("data-reader-paper", !!values.paper);
		post.toggleAttribute("data-equation-numbers", !!values.numbers);
		if (save) {
			try {
				localStorage.setItem(prefKey, JSON.stringify(values));
			} catch {
				/* optional */
			}
		}
	}

	try {
		const saved = JSON.parse(localStorage.getItem(prefKey) ?? "{}");
		for (const field of inputs) {
			const value = saved?.[field.name];
			if (field.type === "checkbox" && typeof value === "boolean")
				field.checked = value;
			if (
				field.type === "range" &&
				typeof value === "number" &&
				Number.isFinite(value)
			)
				field.value = String(value);
		}
	} catch {
		/* defaults */
	}
	apply(false);

	function store() {
		if (locked || paused || !body?.isConnected || !seenScroll || prior) return;
		const saved = measurePosition(body, headings);
		if (!saved.percent) return;
		try {
			localStorage.setItem("reading:" + path, JSON.stringify(saved));
		} catch {
			/* optional */
		}
	}

	function update() {
		frame = 0;
		if (!body || paused) return;
		const rect = body.getBoundingClientRect();
		const extent = rect.height - innerHeight + 88;
		const value =
			extent > 0 ? Math.min(1, Math.max(0, (88 - rect.top) / extent)) : 0;
		meter.style.transform = "scaleX(" + value + ")";
		toolbar.classList.toggle(
			"scroll-away",
			window.scrollY > lastY && window.scrollY > 180,
		);
		lastY = window.scrollY;
		if (value > 0.01 && prior && seenScroll) {
			// The visitor has started reading without accepting the suggestion.
			prior = null;
			prompt.hidden = true;
		}
	}

	function onScroll() {
		if (!body || paused) return;
		seenScroll = true;
		if (!frame) frame = requestAnimationFrame(update);
		if (!locked) {
			clearTimeout(timer);
			timer = window.setTimeout(store, 350);
		}
	}

	function attachBody() {
		body = post.querySelector<HTMLElement>(".custom-md");
		if (!body) return false;
		headings = Array.from(
			body.querySelectorAll<HTMLElement>(":is(h1,h2,h3,h4,h5,h6)[id]"),
		);
		if (location.hash) alignLinkedHeading(body, signal);
		if (body.querySelector(".katex")) {
			const content = body;
			void import("./formula-tools").then(({ mountFormulas }) =>
				mountFormulas(content, signal),
			);
		}
		if (prior && prior.percent < 100) {
			const heading = headings.find((item) => item.id === prior?.heading);
			const title = heading?.textContent?.replace(/#+\s*$/, "").trim();
			prompt.querySelector("span")!.textContent =
				"上次读到 " + prior.percent + "%" + (title ? " · " + title : "");
			prompt.hidden = false;
		} else prior = null;
		update();
		return true;
	}

	// The password component inserts the Markdown after successful unlocking.
	// No listener reads the password or stores the private reading position.
	const observer = new MutationObserver(() => {
		if (attachBody()) observer.disconnect();
	});
	if (!attachBody() && locked)
		observer.observe(post, { childList: true, subtree: true });

	function keepPlace(change: () => void) {
		const position =
			body && body.getBoundingClientRect().top < 88
				? measurePosition(body, headings)
				: null;
		change();
		if (body && position) restorePosition(body, headings, position);
		update();
	}

	function toggleFocus() {
		dialog.close();
		keepPlace(() => {
			focus = !focus;
			root.toggleAttribute("data-reader-focus", focus);
			for (const button of post.querySelectorAll('[data-reader="focus"]')) {
				button.setAttribute("aria-pressed", String(focus));
				const name = focus ? "退出专注" : "专注阅读";
				if (button.closest("dialog")) button.textContent = name;
				else {
					button.setAttribute("aria-label", name);
					button.setAttribute("title", name);
					button.querySelector("span")!.textContent = focus ? "退出" : "专注";
				}
			}
		});
		if (!body || body.getBoundingClientRect().top >= 88) {
			post.scrollIntoView({ block: "start", behavior: "instant" });
		}
		toolbar.classList.remove("scroll-away");
	}

	dialog.addEventListener("input", () => keepPlace(() => apply()), { signal });
	dialog.addEventListener(
		"click",
		(event) => {
			if (event.target === dialog) dialog.close();
		},
		{ signal },
	);
	document.addEventListener(
		"click",
		(event) => {
			const button =
				event.target instanceof Element &&
				event.target.closest<HTMLElement>("button[data-reader]");
			if (!button) return;
			switch (button.dataset.reader) {
				case "settings":
					if (button.closest("#display-setting"))
						document.getElementById("display-settings-switch")?.click();
					showArticleDialog(dialog);
					break;
				case "focus":
					toggleFocus();
					break;
				case "reset":
					dialog.querySelector("form")!.reset();
					keepPlace(() => apply());
					break;
				case "print":
					dialog.close();
					window.print();
					break;
				case "resume":
				case "restart": {
					const saved = prior;
					prior = null;
					prompt.hidden = true;
					if (button.dataset.reader === "resume" && saved && body) {
						restorePosition(body, headings, saved);
					} else if (!locked) {
						try {
							localStorage.removeItem("reading:" + path);
						} catch {
							/* optional */
						}
					}
					break;
				}
			}
		},
		{ signal },
	);
	document.addEventListener(
		"keydown",
		(event) => {
			if (
				focus &&
				event.key === "Escape" &&
				!event.defaultPrevented &&
				!document.querySelector(
					"dialog[open], .fancybox__container, .floating-toc-panel.show, #search-panel:not([inert])",
				)
			) {
				toggleFocus();
			}
		},
		{ signal },
	);
	window.addEventListener("scroll", onScroll, { signal, passive: true });
	window.addEventListener("resize", update, { signal });
	window.addEventListener("pagehide", store, { signal });
	document.addEventListener(
		"visibilitychange",
		() => {
			if (document.hidden) store();
		},
		{ signal },
	);
	document.addEventListener(
		"swup:visit:start",
		() => {
			store();
			paused = true;
			dialog.close();
		},
		{ signal },
	);
	const ready = () => {
		paused = false;
		lastY = window.scrollY;
		update();
	};
	document.addEventListener("swup:visit:abort", ready, { signal });
	document.addEventListener("swup:visit:end", ready, { signal });
	return () => {
		controller.abort();
		observer.disconnect();
		cancelAnimationFrame(frame);
		clearTimeout(timer);
		meter.style.removeProperty("transform");
		grid?.style.removeProperty("--reader-width");
		for (const name of [
			"data-reader",
			"data-reader-focus",
			"data-reader-paper",
		])
			root.removeAttribute(name);
	};
}

function init() {
	dispose?.();
	const article = document.querySelector<HTMLElement>(
		"#post-container[data-article-url]",
	);
	dispose = article ? mountReader(article) : undefined;
}

init();
document.addEventListener("swup:page:view", init);
