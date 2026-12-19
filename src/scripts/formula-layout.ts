// The hint adds a line of text. Read every width before changing a class
// so one overflowing formula never forces a reflow for the next one.
export function updateFormulaOverflow(targets: Iterable<Element>) {
	const changes = new Map<Element, boolean>();
	for (const target of targets) {
		const display = target.closest(".katex-display");
		if (!display || changes.has(display)) continue;
		changes.set(display, display.scrollWidth > display.clientWidth + 4);
	}
	for (const [display, overflow] of changes) {
		display.classList.toggle("formula-scroll", overflow);
	}
}
