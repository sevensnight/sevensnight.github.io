import "./code-collapse.js";
import { showArticleDialog } from "./article-dialog";
import { updateFormulaOverflow } from "./formula-layout";
import { alignLinkedHeading, hashTarget } from "./section-link";
import { mountStudy } from "./study/entry";
import {
	measurePosition,
	readPosition,
	restorePosition,
	takeResumeRequest,
} from "./reading-position";

const root = document.documentElement;
const prefKey = "blog:reading-settings";
let dispose: (() => void) | undefined;

// During a Swup visit the new DOM is inserted before the entrance starts.
// Let the browser lay out the viewport first, then finish a few headings
// per frame instead of forcing every KaTeX and code node into one frame.
function prepareSections(post: HTMLElement, navigating: boolean, signal: AbortSignal, resuming: boolean) {
	if (!post.hasAttribute("data-long-article")) return;
	// Only cache static lists. Display formulas get a horizontal-scroll
	// hint after layout, which changes their height on narrow screens.
	for (const list of post.querySelectorAll<HTMLElement>(".markdown-section > :is(ul,ol)")) {
		if (list.querySelector(".katex") && !list.querySelector(".katex-display, img, video, details, pre")) {
			list.dataset.inlineMathList = "";
		}
	}
	// Leave the opening section at each level in normal flow from the first
	// paint, so its heading margins stay the same once the reader is ready.
	const sections = [...post.querySelectorAll<HTMLElement>(".markdown-section:not(:first-of-type)")];
	let index = 0;
	let frame = 0;
	let revision = 0;
	let width = window.innerWidth;
	const afterLayout = (run: () => void) => {
		frame = requestAnimationFrame(() => { frame = requestAnimationFrame(run); });
	};
	const measureBlocks = () => {
		if (!post.hasAttribute("data-sections-ready") || signal.aborted) return;
		const current = ++revision;
		cancelAnimationFrame(frame);
		delete post.dataset.blocksMeasured;
		// Wait for the fonts requested by this layout. Later glyphs for a song
		// title or a menu must not invalidate every off-screen article block.
		afterLayout(async () => {
			await document.fonts.ready;
			if (signal.aborted || current !== revision) return;
			// A narrow formula's scroll hint needs to be part of its saved
			// height even if the optional formula viewer is still loading.
			updateFormulaOverflow(post.querySelectorAll(".katex-display"));
			afterLayout(() => { post.dataset.blocksMeasured = ""; });
		});
	};
	const finish = () => {
		if (post.hasAttribute("data-sections-ready")) return;
		cancelAnimationFrame(frame);
		post.dataset.sectionsReady = "";
		for (let i = 0; i < index; i++) delete sections[i].dataset.rendered;
		measureBlocks();
	};
	const reveal = () => {
		if (post.hasAttribute("data-sections-ready")) return;
		if (index >= sections.length) return finish();
		const end = Math.min(index + 2, sections.length);
		while (index < end) sections[index++].dataset.rendered = "";
		frame = requestAnimationFrame(reveal);
	};
	signal.addEventListener("abort", () => cancelAnimationFrame(frame), { once: true });
	window.addEventListener("resize", () => {
		// Mobile browser chrome can change the height on every scroll.
		if (window.innerWidth === width) return;
		width = window.innerWidth;
		measureBlocks();
	}, { signal });
	// A cold visit also needs time to paint and respond to input. Only lay
	// out the entire article at once when restoring a destination inside it.
	if (!sections.length || location.hash || resuming || window.scrollY > innerHeight) {
		finish();
		return measureBlocks;
	}
	const start = () => {
		if (!post.hasAttribute("data-sections-ready")) frame = requestAnimationFrame(reveal);
	};
	if (navigating) document.addEventListener("swup:visit:end", start, { signal, once: true });
	else start();
	document.addEventListener("swup:visit:abort", finish, { signal, once: true });
	window.addEventListener("beforeprint", finish, { signal, once: true });
	document.addEventListener("click", (event) => {
		if (post.hasAttribute("data-sections-ready") || !(event.target instanceof Element)) return;
		if (!event.target.closest('a[href*="#"], button[data-reader], button[data-study], #mobile-toc-panel .toc-item')) return;
		finish();
		// A click can beat the ResizeObserver for a newly revealed formula.
		// Include the scroll hints before the link measures its destination.
		updateFormulaOverflow(post.querySelectorAll(".katex-display"));
	}, { signal, capture: true });
	return measureBlocks;
}

function mountReader(post: HTMLElement) {
	const grid = post.closest<HTMLElement>("#main-grid");
	const dialog = post.querySelector<HTMLDialogElement>("#reading-prefs")!;
	const toolbar = document.getElementById("reading-strip")!;
	const meter = document.getElementById("reading-meter")!;
	const prompt = post.querySelector<HTMLElement>(".reading-resume")!;
	const path = post.dataset.articleUrl!;
	const locked = post.hasAttribute("data-encrypted");
	const remember = !locked && !post.hasAttribute("data-draft");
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
	const nativeRestore = root.hasAttribute("data-restore-article");
	let prior = remember && !location.hash && !(nativeRestore && window.scrollY > innerHeight)
		? readPosition(path) : null;
	const resuming = takeResumeRequest(path) && !!prior && prior.percent < 100;
	let frame = 0;
	let timer = 0;
	let lastY = window.scrollY;
	root.dataset.reader = "";
	// When following a heading, dismiss the suggestion before the browser
	// computes its scroll destination. Hiding it on the first scroll frame
	// would move that heading underneath the navigation bar.
	let cancelJump: (() => void) | undefined;
	if (prior || post.hasAttribute("data-long-article")) {
		document.addEventListener("click", (event) => {
			if (!body || !(event.target instanceof Element) || event.defaultPrevented ||
				event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
			const anchor = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
			const id = event.target.closest<HTMLElement>("#mobile-toc-panel [data-heading-id]")?.dataset.headingId;
			const target = id ? document.getElementById(id) : anchor && hashTarget(anchor.hash);
			if (!target || !body.contains(target)) return;
			if (prior) {
				prior = null;
				prompt.hidden = true;
			}
			cancelJump?.();
			if (post.hasAttribute("data-long-article") && !post.hasAttribute("data-blocks-measured")) {
				cancelJump = alignLinkedHeading(body, signal, target);
			}
		}, { signal, capture: true });
	}
	const measureBlocks = prepareSections(post, paused, signal, resuming || nativeRestore);
	if (nativeRestore) {
		const release = () => { delete root.dataset.restoreArticle; };
		if (document.readyState === "complete") release();
		else window.addEventListener("pageshow", release, { once: true, signal });
	}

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
		if (!remember || paused || !body?.isConnected || !seenScroll || prior) return;
		if (readPosition(path)?.manual) return;
		const saved = measurePosition(body, headings);
		if (!saved.percent) return;
		try {
			localStorage.setItem("reading:" + path, JSON.stringify({ ...saved, savedAt: Date.now() }));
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
		if (remember) {
			clearTimeout(timer);
			timer = window.setTimeout(store, 350);
		}
	}

	// Wait for the incoming article's geometry and Swup's scroll reset. A
	// gesture while fonts are in flight always wins over a pending jump.
	function resumeFromArchive(content: HTMLElement) {
		const activity = new AbortController();
		const stop = () => activity.abort();
		signal.addEventListener("abort", stop, { once: true });
		const options = { signal: activity.signal, capture: true, passive: true };
		for (const type of ["pointerdown", "wheel", "keydown", "touchstart", "popstate"])
			window.addEventListener(type, stop, options);
		document.addEventListener("swup:visit:start", stop, options);
		const jump = () => requestAnimationFrame(async () => {
			await document.fonts.ready;
			if (activity.signal.aborted) return;
			stop();
			if (!prior || !content.isConnected || location.hash) return;
			updateFormulaOverflow(content.querySelectorAll(".katex-display"));
			const saved = prior;
			prior = null;
			restorePosition(content, headings, saved);
			update();
		});
		if (paused) document.addEventListener("swup:visit:end", jump, options);
		else jump();
	}

	function attachBody() {
		body = post.querySelector<HTMLElement>(".custom-md");
		if (!body) return false;
		headings = Array.from(
			body.querySelectorAll<HTMLElement>(":is(h1,h2,h3,h4,h5,h6)[id]"),
		);
		if (location.hash) cancelJump = alignLinkedHeading(body, signal);
		if (remember && post.querySelector("[data-study]")) {
			root.dataset.readerStudy = "";
			mountStudy(post, body, signal, () => {
				prior = null;
				prompt.hidden = true;
				cancelJump?.();
			});
			post.addEventListener("study:progress", () => {
				prior = null;
				seenScroll = false;
				prompt.hidden = true;
				clearTimeout(timer);
			}, { signal });
		}
		const tools = post.querySelector<HTMLTemplateElement>("template[data-table-tools]");
		if (tools) {
			const content = body;
			void import("./table-tools").then(({ mountTables }) =>
				mountTables(content, tools, signal),
			);
		}
		if (body.querySelector(".katex")) {
			const content = body;
			void import("./formula-tools").then(({ mountFormulas }) =>
				mountFormulas(content, signal),
			);
		}
		if (resuming) {
			resumeFromArchive(body);
		} else if (prior && prior.percent < 100) {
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
		measureBlocks?.();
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
					} else if (remember) {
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
			"data-reader-study",
			"data-restore-article",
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
