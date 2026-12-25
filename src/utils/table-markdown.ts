// Work on a detached copy so exporting never changes the live table or its
// selection. KaTeX contains both visual and accessible copies of every formula.
function cellText(cell: HTMLTableCellElement): string {
	const copy = cell.cloneNode(true) as HTMLTableCellElement;
	for (const formula of copy.querySelectorAll(".katex,[data-prose-tex]")) {
		const source =
			formula.getAttribute("data-prose-tex") ??
			formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
		if (source) formula.replaceWith(`$${source}$`);
	}
	for (const image of copy.querySelectorAll("img"))
		image.replaceWith(image.alt);
	for (const br of copy.querySelectorAll("br")) br.replaceWith("\n");
	for (const code of copy.querySelectorAll("code")) {
		const text = code.textContent ?? "";
		const runs = text.match(/`+/g) ?? [];
		const fence = "`".repeat(1 + Math.max(0, ...runs.map((run) => run.length)));
		const pad = runs.length ? " " : "";
		code.replaceWith(fence + pad + text + pad + fence);
	}
	return (copy.textContent ?? "").trim();
}

export function markdownRows(rows: string[][]): string {
	if (!rows[0]?.length) return "";
	const format = (cells: string[]) =>
		"| " +
		cells
			.map((value) => value.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>"))
			.join(" | ") +
		" |";
	return [
		format(rows[0]),
		format(rows[0].map(() => "---")),
		...rows.slice(1).map(format),
	].join("\n");
}

export function tableMarkdown(table: HTMLTableElement) {
	return markdownRows(
		Array.from(table.rows, (row) => Array.from(row.cells, cellText)),
	);
}
