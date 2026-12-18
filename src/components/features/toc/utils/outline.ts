interface Heading {
	depth: number;
	text: string;
}

export interface OutlineRow {
	parents: number[];
	branch: boolean;
	label: string;
}

export function outline(items: Heading[]): OutlineRow[] {
	const parents: number[] = [];
	return items.map((item, i) => {
		while (
			parents.length &&
			items[parents[parents.length - 1]].depth >= item.depth
		)
			parents.pop();
		const row = {
			parents: [...parents],
			branch: items[i + 1]?.depth > item.depth,
			label: item.text.toLowerCase(),
		};
		parents.push(i);
		return row;
	});
}

export function outlineVisibility(
	rows: OutlineRow[],
	collapsed: Set<number>,
	query: string,
) {
	const keyword = query.trim().toLowerCase();
	if (!keyword)
		return rows.map((row) => row.parents.every((i) => !collapsed.has(i)));
	const matches = rows.map((row) => row.label.includes(keyword));
	for (let i = 0; i < rows.length; i++) {
		if (matches[i])
			for (const parent of rows[i].parents) matches[parent] = true;
	}
	return matches;
}

// Keep the active item visible without allowing scrollIntoView to move the document.
export function revealItem(panel: HTMLElement, item: HTMLElement) {
	const bounds = panel.getBoundingClientRect();
	const target = item.getBoundingClientRect();
	if (target.top < bounds.top || target.bottom > bounds.bottom) {
		panel.scrollTop += target.top - bounds.top - panel.clientHeight / 3;
	}
}
