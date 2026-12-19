import { tableMarkdown } from "../utils/table-markdown";
import { showArticleDialog } from "./article-dialog";
import { copyText } from "./clipboard";

// Only pivot simple tables with a single header row. A merged cell must never
// be mistaken for a heading in an adjacent column.
function columnView(table: HTMLTableElement) {
	const rows = Array.from(table.rows);
	const width = rows[0]?.cells.length ?? 0;
	if (width <= rows.length || table.tHead?.rows.length !== 1 || table.tFoot ||
		rows.some((row) => row.cells.length !== width ||
			Array.from(row.cells).some((cell) => cell.colSpan !== 1 || cell.rowSpan !== 1))) {
		return null;
	}
	const result = document.createElement("table");
	if (table.caption) result.append(table.caption.cloneNode(true));
	const body = result.createTBody();
	for (let i = 0; i < width; i++) {
		const row = body.insertRow();
		for (const source of rows) {
			const cell = source.cells[i].cloneNode(true) as HTMLTableCellElement;
			if (cell.tagName === "TH") cell.scope = "row";
			row.append(cell);
		}
	}
	return result;
}

function openTable(
	table: HTMLTableElement,
	viewer: HTMLDialogElement,
	signal: AbortSignal,
) {
	// Leave the actual table in place. Its horizontal position and the reader's
	// vertical position must survive wrapping, resizing and closing the dialog.
	const dialog = viewer.cloneNode(true) as HTMLDialogElement;
	const viewport = dialog.querySelector<HTMLElement>(".table-viewport")!;
	const wrap = dialog.querySelector<HTMLButtonElement>("[data-wrap]")!;
	const copy = dialog.querySelector<HTMLButtonElement>("[data-copy]")!;
	const status = dialog.querySelector<HTMLElement>("[role=status]")!;
	const preview = table.cloneNode(true) as HTMLTableElement;
	preview.removeAttribute("id");
	for (const node of preview.querySelectorAll("[id]")) node.removeAttribute("id");
	for (const node of preview.querySelectorAll("[data-fancybox]"))
		node.removeAttribute("data-fancybox");
	const pivot = dialog.querySelector<HTMLButtonElement>("[data-columns]")!;
	const columns = columnView(preview);
	pivot.hidden = !columns;
	const show = (byColumn: boolean) => {
		const active = columns && byColumn ? columns : preview;
		viewport.replaceChildren(active);
		viewport.scrollTo(0, 0);
		viewport.toggleAttribute("data-many-columns", active.rows[0]?.cells.length > 6);
		pivot.setAttribute("aria-pressed", String(active === columns));
		pivot.title = active === columns ? "还原行列" : "按列查看";
		dialog.querySelector("strong")!.textContent = active === columns ? "按列预览" : "表格预览";
	};
	pivot.onclick = () => show(pivot.getAttribute("aria-pressed") !== "true");
	show(table.offsetWidth > innerWidth && table.rows.length <= 6 && table.rows[0]?.cells.length >= 8);
	viewport.style.fontSize = getComputedStyle(table).fontSize;
	wrap.onclick = () => {
		const active = viewport.toggleAttribute("data-wrap-lines");
		wrap.setAttribute("aria-pressed", String(active));
	};
	copy.onclick = async () => {
		status.textContent = "";
		await copyText(copy, tableMarkdown(table));
		if (copy.dataset.copied) status.textContent = "已复制原表 Markdown";
	};
	const close = () => dialog.close();
	dialog.querySelector<HTMLButtonElement>("[data-close]")!.onclick = close;
	dialog.onclick = (event) => { if (event.target === dialog) close(); };
	document.addEventListener("swup:visit:start", close);
	window.addEventListener("beforeprint", close);
	signal.addEventListener("abort", close, { once: true });
	dialog.onclose = () => {
		signal.removeEventListener("abort", close);
		document.removeEventListener("swup:visit:start", close);
		window.removeEventListener("beforeprint", close);
		dialog.remove();
	};
	document.body.append(dialog);
	showArticleDialog(dialog);
	viewport.focus({ preventScroll: true });
}

export function mountTables(
	body: HTMLElement,
	tools: HTMLTemplateElement,
	signal: AbortSignal,
) {
	if (signal.aborted || !body.isConnected) return;
	const control = tools.content.querySelector<HTMLButtonElement>(".table-expand");
	const viewer = tools.content.querySelector("dialog");
	if (!control || !viewer) return;

	// Compare the table with the entire column, not the smaller space left by
	// the button. Otherwise a table that just fits can never lose the button.
	const frames = new Set<HTMLDivElement>();
	const widths = new WeakMap<Element, number>();
	const observer = new ResizeObserver((entries) => {
		const changed = new Set<HTMLElement>();
		// Use the dimensions already measured by the browser. Reading offsetWidth
		// here would force a layout of chapters still outside the viewport.
		for (const { target, borderBoxSize, contentRect } of entries) {
			widths.set(target, borderBoxSize?.[0]?.inlineSize ?? contentRect.width);
			const frame = target.closest<HTMLElement>(".reader-table-frame");
			if (frame) changed.add(frame);
		}
		for (const frame of changed) {
			const width = widths.get(frame);
			const tableWidth = widths.get(frame.querySelector("table")!);
			if (width === undefined || tableWidth === undefined) continue;
			const button = frame.querySelector<HTMLButtonElement>(".table-expand")!;
			const hidden = !width || tableWidth <= width + 1;
			if (button.hidden !== hidden) button.hidden = hidden;
		}
	});
	const tables = body.querySelectorAll<HTMLTableElement>(".table-wrapper > table");
	tables.forEach((table, i) => {
		const scroller = table.parentElement!;
		const frame = document.createElement("div");
		frame.className = "reader-table-frame";
		const expand = control.cloneNode(true) as HTMLButtonElement;
		expand.setAttribute("aria-label", `放大第 ${i + 1} 张表格`);
		expand.onclick = () => openTable(table, viewer, signal);
		scroller.before(frame);
		frame.append(scroller, expand);
		frames.add(frame);
		observer.observe(frame);
		observer.observe(table);
	});
	signal.addEventListener("abort", () => {
		observer.disconnect();
		for (const frame of frames) {
			if (frame.isConnected && frame.firstElementChild) frame.replaceWith(frame.firstElementChild);
		}
	}, { once: true });
}
