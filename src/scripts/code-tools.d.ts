export function blockText(code: Element, onlySelected?: boolean): string;
export function codeFileName(language: string, title?: string): string;
export function attachCodeTools(
	frame: HTMLElement,
	pre: HTMLElement,
	lineCount: number,
	preview: number,
): void;
export function selectCodeLines(
	frame: HTMLElement,
	start: number,
	end: number,
): HTMLElement | undefined;
export function initCodeTools(): void;
