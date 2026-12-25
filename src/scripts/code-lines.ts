// Reading, the code toolbar and the comparison panel must see exactly the
// same source, even when only the first few rows have been highlighted.
export function codeLines(root: Element, selected = false): string[] {
	const rows = root.querySelectorAll(selected ? ".ec-line.line-picked .code" : ".ec-line .code:not(summary *)");
	const values = Array.from(rows, row => row.textContent === "\n" ? "" : row.textContent || "");
	const tail = !selected && root.querySelector(".ec-tail");
	if (tail) return values.concat((tail.textContent || "").split("\n"));
	if (!values.length && !selected) {
		for (const row of root.querySelectorAll("span.line")) values.push(row.textContent || "");
	}
	return values;
}

const prepared = new WeakMap<HTMLElement, [string[], number[][]] | null>();
export function prepareCodeLines(root: Element) {
	const tail = root.querySelector<HTMLElement>(".ec-tail");
	if (!tail || prepared.has(tail)) return;
	try {
		const [palette, runs] = JSON.parse(tail.dataset.ecRuns || "");
		if (Array.isArray(palette) && Array.isArray(runs) && palette.every(style =>
			typeof style === "string" && (!style || style === "indent" || /^--\w+:[#\w. -]+(?:;--\w+:[#\w. -]+)*;?$/.test(style)))) {
			prepared.set(tail, [palette, runs]);
			return;
		}
	} catch { /* Plain rows are still usable if metadata is missing. */ }
	prepared.set(tail, null);
}

function highlight(body: HTMLElement, source: string, palette: string[], run: number[]) {
	if (!Array.isArray(run) || run.length % 2 !== 1 || !run.every(n => Number.isSafeInteger(n) && n >= 0))
		return false;
	let offset = 0;
	for (let i = 1; i < run.length; i += 2) {
		const style = palette[run[i]];
		if (style === undefined) return false;
		const value = source.slice(offset, offset + run[i + 1]);
		offset += run[i + 1];
		if (!style) body.append(value);
		else {
			const span = body.ownerDocument.createElement("span");
			if (style === "indent") span.className = "indent";
			else span.style.cssText = style;
			span.textContent = value;
			body.append(span);
		}
	}
	return offset === source.length;
}

export function materializeCodeLines(root: Element) {
	const tail = root.querySelector<HTMLElement>(".ec-tail");
	if (!tail) return;
	prepareCodeLines(root);
	const meta = prepared.get(tail);
	const fragment = tail.ownerDocument.createDocumentFragment();
	const first = Number(tail.dataset.ecStart);
	const frame = tail.closest(".frame");
	const div = (cls: string) => {
		const el = tail.ownerDocument.createElement("div");
		el.className = cls;
		return el;
	};
	const lines = (tail.textContent || "").split("\n");
	for (const [i, source] of lines.entries()) {
		const line = div("ec-line");
		if (tail.dataset.ecNumbered === "1") {
			const gutter = div("gutter");
			const number = div("ln");
			number.setAttribute("aria-hidden", "true");
			number.textContent = String(first + i);
			gutter.append(number);
			line.append(gutter);
		}
		const body = div("code");
		const run = meta?.[1][i];
		if (!source || !meta || !run || !highlight(body, source, meta[0], run)) body.textContent = source || "\n";
		else if (run[0]) line.style.setProperty("--ecIndent", run[0] + "ch");
		line.append(body);
		fragment.append(line);
	}
	tail.replaceWith(fragment);
	frame?.dispatchEvent(new CustomEvent("code:materialized", { bubbles: true }));
}

// Browser find can select the plain source directly. A text fragment can
// instead scroll the clipped <pre> before the toolbar has mounted, without
// exposing the matched text to JS. In that case locate the visible line by
// binary search. Neither path measures anything during normal page scrolling.
export function visibleCodeOffset(tail: HTMLElement) {
	const pre = tail.closest("pre");
	const text = tail.firstChild;
	if (!pre?.scrollTop || !(text instanceof Text) || !text.length) return;
	const box = pre.getBoundingClientRect();
	if (box.bottom <= 0 || box.top >= innerHeight) return;
	const center = box.top + box.height / 2;
	const range = document.createRange();
	let low = 0, high = text.length - 1;
	while (low < high) {
		const middle = (low + high) >>> 1;
		range.setStart(text, middle);
		range.setEnd(text, middle + 1);
		if (range.getBoundingClientRect().bottom < center) low = middle + 1;
		else high = middle;
	}
	return low;
}

export function revealCodeMatch(tail: HTMLElement, match?: Selection | number) {
	const pre = tail.closest("pre");
	const toggle = pre?.closest(".collapsed")?.querySelector<HTMLButtonElement>(".collapse-toggle-btn");
	const text = tail.firstChild;
	if (match === undefined || !pre || !toggle || !(text instanceof Text)) return;
	const range = document.createRange();
	let start = typeof match === "number" ? match : 0, end = 0;
	const selection = typeof match !== "number" ? match : null;
	if (selection) {
		if (!selection.rangeCount) return;
		const selected = selection.getRangeAt(0);
		if (selected.startContainer !== text || selected.endContainer !== text || selected.collapsed) return;
		start = selected.startOffset;
		end = selected.endOffset;
	}
	toggle.click();
	const rows = pre.querySelectorAll(".ec-line .code");
	const locate = (offset: number) => {
		const prefix = text.data.slice(0, offset);
		const row = rows[Number(tail.dataset.ecStart) + prefix.split("\n").length - 2];
		if (!row) return;
		let column = offset - prefix.lastIndexOf("\n") - 1;
		const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const length = (node as Text).length;
			if (column <= length) return { node, column, row };
			column -= length;
		}
	};
	const from = locate(start);
	const to = selection && locate(end);
	if (selection && from && to) {
		range.setStart(from.node, from.column);
		range.setEnd(to.node, to.column);
		selection.removeAllRanges();
		selection.addRange(range);
	}
	from?.row.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
}
