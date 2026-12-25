import { codeAnchor } from "../../utils/reading-anchor";
import { articleMarks, bookmark, changePage } from "./library";

// Only public article pages install these triggers. No shelf catalogue, text
// traversal, formula index, annotation UI or styles are needed at first paint.
export function mountStudy(
	post: HTMLElement,
	body: HTMLElement,
	signal: AbortSignal,
	dismissResume: () => void,
) {
	const path = post.dataset.articleUrl!;
	let notes: Promise<void> | undefined;
	const showMarks = () =>
		(notes ??= import("./notes").then(m => {
			if (!signal.aborted) m.mountNotes(body, path, signal);
		}));
	const track = () => {
		if (signal.aborted || !body.isConnected) return;
		void changePage(path, { visitedAt: Date.now() }).catch(() => {});
		void articleMarks(path)
			.then(items => {
				if (items.some(item => item.type === "passage") && !signal.aborted) void showMarks();
			})
			.catch(() => {});
	};
	if ("requestIdleCallback" in window) {
		const id = requestIdleCallback(track, { timeout: 2200 });
		signal.addEventListener("abort", () => cancelIdleCallback(id), { once: true });
	} else setTimeout(track, 650);
	document.addEventListener(
		"study:marks",
		() => {
			void showMarks();
		},
		{ signal, once: true },
	);
	let selectionTimer = 0;
	let toolbar: (() => void) | undefined;
	document.addEventListener(
		"selectionchange",
		() => {
			clearTimeout(selectionTimer);
			const selection = getSelection();
			if (
				!selection?.anchorNode ||
				selection.isCollapsed ||
				!body.contains(selection.anchorNode) ||
				!body.contains(selection.focusNode) ||
				selection.anchorNode.parentElement?.closest("pre,.katex,.expressive-code")
			)
				return;
			selectionTimer = window.setTimeout(async () => {
				const mod = await import("./notes");
				if (signal.aborted || document.querySelector("dialog[open]")) return;
				toolbar?.();
				toolbar = mod.selectionTools(post, body, signal);
			}, 145);
		},
		{ signal },
	);
	signal.addEventListener("abort", () => clearTimeout(selectionTimer), { once: true });
	const open = async (tab: string, target?: HTMLElement) => {
		if (tab === "save-code" || tab === "save-formula") {
			if (!target || !body.contains(target)) return;
			const mod = await import("./notes");
			if (signal.aborted) return;
			const formula = tab === "save-formula";
			let anchor: string, label: string;
			if (formula) {
				const { assetAnchors } = await import("./locations");
				assetAnchors(body);
				anchor = target.id;
				label = target.querySelector("annotation")?.textContent || "公式";
			} else {
				const block = target.closest<HTMLElement>(".expressive-code")!;
				anchor =
					target.querySelector<HTMLElement>('[data-code-action="line-link"]')?.dataset.anchor ||
					codeAnchor(block);
				label =
					(target.dataset.language || "代码") +
					" · " +
					(anchor.match(/-L(\d+)(?:-L(\d+))?$/)?.[0].slice(1) || "第 1 行");
			}
			if (anchor && !signal.aborted) {
				try {
					await mod.editMark(bookmark(path, formula ? "formula" : "code", anchor, label), false);
				} catch {
					mod.message(mod.storageError);
				}
			}
			return;
		}
		const { showStudy } = await import("./panel");
		if (!signal.aborted) void showStudy(tab, body);
	};
	document.addEventListener(
		"click",
		event => {
			const button = (event.target as Element)?.closest<HTMLElement>("button[data-study]");
			if (button && (post.contains(button) || button.closest("#reading-strip")))
				void open(button.dataset.study!);
		},
		{ signal },
	);
	body.addEventListener(
		"study:open",
		event => {
			if (event instanceof CustomEvent) void open(event.detail, event.target as HTMLElement);
		},
		{ signal },
	);

	let jump = 0;
	let active: AbortController | undefined;
	const navigate = async (value?: string) => {
		let anchor: string;
		try {
			anchor = value || decodeURIComponent(location.hash.slice(1));
		} catch {
			return;
		}
		const id = ++jump;
		active?.abort();
		if (!value && !/^(?:code-|passage-|figure-|math-|equation-\d+$|cite-)/.test(anchor)) return;
		const visit = new AbortController();
		active = visit;
		// A slow dynamic import must not pull the viewport back after input.
		const interrupt = () => visit.abort();
		const gestures = ["pointerdown", "wheel", "keydown", "touchstart", "popstate"];
		for (const type of gestures)
			window.addEventListener(type, interrupt, {
				signal: visit.signal, passive: true, capture: true,
			});
		const { follow } = await import("./locations");
		if (signal.aborted || id !== jump || visit.signal.aborted) return;
		dismissResume();
		requestAnimationFrame(() => {
			if (signal.aborted || visit.signal.aborted || id !== jump) return;
			// follow() takes over scroll cancellation. Its highlight can remain
			// visible as the reader scrolls through the destination.
			for (const type of gestures) window.removeEventListener(type, interrupt, true);
			if (!follow(body, anchor, visit.signal)) {
				void import("./notes").then(m => m.message("原文位置已变化，请在本文索引中重新定位。"));
				return;
			}
			if (value) {
				const url = new URL(location.href);
				url.hash = encodeURIComponent(anchor);
				if (url.href !== location.href)
					history.pushState(
						{ ...history.state, url: url.pathname + url.search + url.hash },
						"",
						url.href,
					);
			}
		});
	};
	const locationChanged = () => {
		void navigate();
	};
	post.addEventListener(
		"study:jump",
		event => {
			if (event instanceof CustomEvent && typeof event.detail === "string") void navigate(event.detail);
		},
		{ signal },
	);
	window.addEventListener("hashchange", locationChanged, { signal });
	if (document.documentElement.classList.contains("is-changing")) {
		document.addEventListener("swup:visit:end", locationChanged, { signal, once: true });
	} else locationChanged();
	signal.addEventListener("abort", () => active?.abort(), { once: true });
}
