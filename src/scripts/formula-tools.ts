import { showArticleDialog } from "./article-dialog";
import { copyText } from "./clipboard";
import { updateFormulaOverflow } from "./formula-layout";
import { hashTarget } from "./section-link";

function control(label: string, onClick: (button: HTMLButtonElement) => void) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "btn-regular";
	button.textContent = label;
	button.addEventListener("click", () => onClick(button));
	return button;
}

function showFormula(formula: HTMLElement, signal: AbortSignal) {
	const latex = formula.querySelector(
		'annotation[encoding="application/x-tex"]',
	)?.textContent;
	const display = formula.closest<HTMLElement>(".katex-display");
	const dialog = document.createElement("dialog");
	dialog.className = "article-dialog math-viewer";
	dialog.setAttribute("aria-label", "查看公式");
	const header = document.createElement("header");
	const title = document.createElement("strong");
	title.textContent = display?.dataset.number
		? "公式 " + display.dataset.number
		: "行内公式";
	header.append(
		title,
		control("关闭", () => dialog.close()),
	);
	const viewport = document.createElement("div");
	viewport.className = "formula-viewport";
	viewport.tabIndex = 0;
	const content = formula.cloneNode(true) as HTMLElement;
	content.removeAttribute("id");
	for (const element of content.querySelectorAll("[id]"))
		element.removeAttribute("id");
	viewport.append(content);

	const controls = document.createElement("div");
	controls.className = "formula-controls";
	const label = document.createElement("label");
	const slider = document.createElement("input");
	slider.type = "range";
	slider.min = "70";
	slider.max = "300";
	slider.step = "10";
	slider.value = "150";
	slider.setAttribute("aria-label", "公式缩放");
	const value = document.createElement("output");
	const zoom = () => {
		viewport.style.fontSize = slider.value + "%";
		value.value = slider.value + "%";
	};
	zoom();
	slider.addEventListener("input", zoom);
	label.append(slider, value);
	controls.append(label);
	if (latex)
		controls.append(
			control("复制 LaTeX", (button) => void copyText(button, latex)),
		);
	if (display?.id && !formula.closest("[data-encrypted]")) {
		if (formula.closest("#post-container")?.querySelector("[data-study]")) {
			controls.append(control("收藏公式", () => {
				dialog.close();
				display.dispatchEvent(new CustomEvent("study:open", { bubbles:true, detail:"save-formula" }));
			}));
		}
		controls.append(
			control("复制链接", (button) => {
				const url = new URL(
					document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
						?.href || location.href,
				);
				url.hash = display.id;
				void copyText(button, url.href);
			}),
		);
	}
	dialog.append(header, viewport, controls);
	document.body.append(dialog);
	const close = () => dialog.close();
	signal.addEventListener("abort", close, { once: true });
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) close();
	});
	dialog.addEventListener(
		"close",
		() => {
			signal.removeEventListener("abort", close);
			dialog.remove();
		},
		{ once: true },
	);
	showArticleDialog(dialog);
}

export function mountFormulas(body: HTMLElement, signal: AbortSignal) {
	if (signal.aborted || !body.isConnected) return;
	const displays = [...body.querySelectorAll<HTMLElement>(".katex-display")];
	const sizes = new ResizeObserver((entries) => {
		updateFormulaOverflow(entries.map(({ target }) => target));
	});

	displays.forEach((display, index) => {
		const id = "equation-" + (index + 1);
		if (!display.id && !document.getElementById(id)) display.id = id;
		display.dataset.number = String(index + 1);
		display.tabIndex = 0;
		display.title = "点击放大或复制公式";
		display.setAttribute("aria-keyshortcuts", "Enter");
		sizes.observe(display);
		if (display.firstElementChild) sizes.observe(display.firstElementChild);
	});

	const linked = hashTarget();
	// The study navigator waits for Swup and fonts before aligning public
	// equation links. Keep the original fallback for other pages.
	if (linked?.matches(".katex-display") && body.contains(linked) &&
		(!/^equation-\d+$/.test(linked.id) || !body.closest("#post-container")?.querySelector("[data-study]"))) {
		linked.scrollIntoView({ block: "center", behavior: "instant" });
	}
	body.addEventListener(
		"click",
		(event) => {
			if (
				!(event.target instanceof Element) ||
				event.target.closest("a,button,summary") ||
				event.defaultPrevented ||
				!window.getSelection()?.isCollapsed
			)
				return;
			const formula =
				event.target.closest<HTMLElement>(".katex") ??
				event.target
					.closest(".katex-display")
					?.querySelector<HTMLElement>(".katex");
			if (formula) showFormula(formula, signal);
		},
		{ signal },
	);
	body.addEventListener(
		"keydown",
		(event) => {
			if (
				!(event.target instanceof Element) ||
				event.key !== "Enter" ||
				!event.target.matches(".katex-display")
			)
				return;
			event.preventDefault();
			const formula = event.target.querySelector<HTMLElement>(".katex");
			if (formula) showFormula(formula, signal);
		},
		{ signal },
	);
	// Keep the original scale on screen. Limit oversized displays to the
	// printable width of an A4 sheet when the browser enters print mode.
	window.addEventListener(
		"beforeprint",
		() => {
			const scales = displays.map((display) => {
				const width =
					display.querySelector<HTMLElement>(".katex-html")?.scrollWidth ?? 0;
				return Math.min(1, 620 / Math.max(1, width));
			});
			displays.forEach((el, i) =>
				el.style.setProperty("--print-zoom", String(scales[i])),
			);
		},
		{ signal },
	);
	signal.addEventListener("abort", () => sizes.disconnect(), { once: true });
}
