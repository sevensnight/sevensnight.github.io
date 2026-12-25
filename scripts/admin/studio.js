// Both the writing surface and the device preview are sandboxed documents.
// Offscreen measurements only need the initial palette.
export function syncArticleTheme(doc, signal, live = true) {
	const host = document.documentElement;
	const root = doc.documentElement;
	const match = () => {
		const css = getComputedStyle(host);
		const dark = css.colorScheme === "dark";
		root.style.setProperty("--hue", css.getPropertyValue("--hue"));
		root.classList.toggle("dark", dark);
		root.dataset.theme = dark ? "github-dark" : "github-light";
	};
	match();
	if (!live || signal.aborted) return;
	const observer = new MutationObserver(match);
	observer.observe(host, { attributes: true, attributeFilter: ["style", "data-theme"] });
	matchMedia("(prefers-color-scheme: dark)").addEventListener("change", match, { signal });
	signal.addEventListener("abort", () => observer.disconnect(), { once: true });
}

export const icon = name => `<svg aria-hidden="true"><use href="/icons.svg#${name}"></use></svg>`;
export const escapeHTML = value =>
	String(value ?? "").replace(
		/[&<>"']/g,
		char =>
			({
				"&": "&amp;",
				"<": "&lt;",
				">": "&gt;",
				'"': "&quot;",
				"'": "&#39;",
			})[char],
	);
export const btn = (id, name, symbol, className = "") =>
	`<button type="button" id="${id}" class="${className}">${symbol ? icon(symbol) : ""}${escapeHTML(name)}</button>`;
export const iconButton = (name, symbol, attributes) =>
	`<button type="button" class="square" title="${name}" aria-label="${name}" ${attributes}>${icon(symbol)}</button>`;

export const when = time =>
	new Date(time).toLocaleString("zh-CN", {
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
export function sizeOf(size) {
	return size < 1024
		? size + " B"
		: size < 1048576
			? Math.ceil(size / 1024) + " KB"
			: (size / 1048576).toFixed(1) + " MB";
}

export function dialog(title, content, footer = "", wide = false) {
	const box = document.createElement("dialog");
	box.className = "studio-dialog" + (wide ? " wide-dialog" : "");
	box.setAttribute("aria-label", title);
	box.innerHTML = `<header><h2>${escapeHTML(title)}</h2>${iconButton("关闭", "close", "data-cancel")}</header>
		<div class="studio-body">${content}</div><p role="alert" class="dialog-error" hidden></p>
		${footer ? `<footer>${footer}</footer>` : ""}`;
	box.addEventListener("click", event => {
		if (event.target.closest("[data-cancel]")) box.close();
	});
	box.addEventListener("keydown", event => {
		event.stopPropagation();
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") event.preventDefault();
	});
	box.addEventListener("close", () => box.remove(), { once: true });
	document.body.append(box);
	box.showModal();
	return box;
}

export function handle(box, selector, task) {
	const trigger = box.querySelector(selector);
	trigger.onclick = async () => {
		const error = box.querySelector(".dialog-error");
		trigger.disabled = true;
		error.hidden = true;
		try {
			await task();
		} catch (e) {
			error.textContent = e.message;
			error.hidden = false;
		} finally {
			trigger.disabled = false;
		}
	};
}

// Line diff for two local revisions. Skip identical edges and bound the matrix
// for long pasted documents. Large replacements are still shown in full.
export function lineDiff(before, after) {
	const a = before.split("\n"),
		b = after.split("\n");
	let start = 0,
		end = 0;
	while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
	while (end + start < Math.min(a.length, b.length) && a.at(-end - 1) === b.at(-end - 1)) end++;
	const m = a.length - start - end,
		n = b.length - start - end;
	const table = (m + 1) * (n + 1) <= 600000 ? new Uint32Array((m + 1) * (n + 1)) : null;
	const at = (i, j) => i * (n + 1) + j;
	if (table) {
		for (let i = m - 1; i >= 0; i--)
			for (let j = n - 1; j >= 0; j--) {
				table[at(i, j)] =
					a[start + i] === b[start + j]
						? table[at(i + 1, j + 1)] + 1
						: Math.max(table[at(i + 1, j)], table[at(i, j + 1)]);
			}
	}
	const lines = [];
	for (let i = 0, j = 0; i < m || j < n; ) {
		if (i < m && j < n && a[start + i] === b[start + j]) {
			lines.push("  " + a[start + i++]);
			j++;
		} else if (i < m && (j === n || !table || table[at(i + 1, j)] >= table[at(i, j + 1)])) {
			lines.push("- " + a[start + i++]);
		} else lines.push("+ " + b[start + j++]);
	}
	return lines;
}

export function diffHTML(lines) {
	return lines.length
		? `<pre class="studio-diff">${lines
				.map(line => {
					const cls = line.startsWith("+") ? "plus" : line.startsWith("-") ? "minus" : "";
					return `<span class="${cls}">${escapeHTML(line)}</span>`;
				})
				.join("\n")}</pre>`
		: '<p class="muted">两个版本内容相同。</p>';
}
