import { showArticleDialog } from "./article-dialog.ts";
import { copyText } from "./clipboard.ts";
import { articleLink, codeAnchor, publicArticle } from "../utils/reading-anchor.ts";

const selected = new WeakMap();
let menu;
let viewer;

export function blockText(code, onlySelected = false) {
	const selector = onlySelected
		? ".ec-line.line-picked .code"
		: ".ec-line .code:not(summary *)";
	let rows = Array.from(code.querySelectorAll(selector));
	if (!rows.length && !onlySelected)
		rows = Array.from(code.querySelectorAll("span.line"));
	if (!rows.length) return onlySelected ? "" : code.textContent || "";
	return rows.map((row) => row.textContent || "").join("\n");
}

export function codeFileName(language, title = "") {
	const lang = String(language || "").toLowerCase();
	const extensions = {
		javascript: "js",
		typescript: "ts",
		python: "py",
		cpp: "cpp",
		c: "c",
		java: "java",
		shell: "sh",
		bash: "sh",
		yaml: "yml",
		rust: "rs",
		markdown: "md",
		json: "json",
		css: "css",
		html: "html",
		sql: "sql",
		go: "go",
		"c#": "cs",
		sage: "sage",
	};
	const extension = Object.hasOwn(extensions, lang) ? extensions[lang] : "txt";
	const stem = title
		.trim()
		.split(/[\\/]/)
		.pop()
		.replace(/\.[^.]+$/, "")
		.replace(/[^\p{L}\p{N}_. -]/gu, "")
		.slice(0, 64);
	return (stem || "code") + "." + extension;
}

function download(frame, text) {
	const url = URL.createObjectURL(
		new Blob([text], { type: "text/plain;charset=utf-8" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = codeFileName(
		frame.dataset.language,
		frame.querySelector(".title")?.textContent,
	);
	link.dataset.noSwup = "";
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function action(name, label, text = label) {
	const button = document.createElement("button");
	button.type = "button";
	button.dataset.codeAction = name;
	button.title = label;
	button.setAttribute("aria-label", label);
	button.textContent = text;
	return button;
}

export function attachCodeTools(frame, pre, lineCount, preview) {
	if (!frame || !pre || frame.querySelector(".code-tools")) return;
	const tools = document.createElement("div");
	tools.className = "code-tools";
	tools.setAttribute("role", "group");
	tools.setAttribute("aria-label", "代码工具");
	const copy = frame.querySelector(".copy-btn") || action("copy", "复制代码");
	copy.type = "button";
	copy.title = "复制全部代码";
	copy.setAttribute("aria-label", copy.title);
	copy.dataset.codeAction = "copy";
	const more = action("menu", "更多代码操作", "•••");
	more.setAttribute("aria-haspopup", "dialog");
	const selection = action("selected", "复制所选行");
	selection.hidden = true;
	tools.append(selection, more);
	const toggle = frame.querySelector(".collapse-toggle-btn");
	if (toggle) {
		tools.append(toggle);
		const rest = Math.max(0, lineCount - preview);
		const extra = action(
			"expand",
			rest ? "展开余下 " + rest + " 行" : "展开全部",
		);
		extra.className = "code-extra";
		frame.append(extra);
	}
	tools.append(copy);
	pre.before(tools);
}

function updateSelection(frame, line, range) {
	const lines = [...frame.querySelectorAll("pre .ec-line")];
	const index = lines.indexOf(line);
	const anchor = range && selected.has(frame) ? selected.get(frame) : index;
	const clear = anchor === index && line.classList.contains("line-picked");
	if (clear) selected.delete(frame);
	else selected.set(frame, anchor);
	paintSelection(frame, lines, Math.min(index, anchor), Math.max(index, anchor), clear);
}

export function selectCodeLines(frame, start, end) {
	const lines = frame.querySelectorAll("pre .ec-line");
	if (start < 1 || start > end || end > lines.length) return;
	selected.set(frame, start - 1);
	paintSelection(frame, lines, start - 1, end - 1, false);
	return lines[start - 1];
}

function paintSelection(frame, lines, min, max, clear) {
	for (const old of frame.querySelectorAll(".line-picked"))
		old.classList.remove("line-picked");
	if (!clear) {
		for (let i = min; i <= max; i++) lines[i].classList.add("line-picked");
	}
	const button = frame.querySelector('[data-code-action="selected"]');
	if (button) {
		button.hidden = clear;
		button.textContent = "复制 " + (max - min + 1) + " 行";
		if (!publicArticle(frame)) return;
		const hash = clear ? "" : codeAnchor(frame.closest(".expressive-code"), min + 1, max + 1);
		let link = frame.querySelector('[data-code-action="line-link"]');
		if (!link && hash) {
			link = action("line-link", "复制所选行链接", "行链接");
			button.after(link);
		}
		if (link) {
			link.hidden = !hash;
			link.dataset.anchor = hash;
		}
	}
}

function openViewer(frame) {
	const dialog = document.createElement("dialog");
	dialog.className = "article-dialog code-viewer";
	dialog.setAttribute("aria-label", "全屏代码");
	const wrapper = document.createElement("div");
	wrapper.className = "expressive-code";
	const full = frame.cloneNode(true);
	full
		.querySelectorAll(".code-tools,.code-extra,.copy-btn,.collapse-toggle-btn")
		.forEach((item) => item.remove());
	full.querySelectorAll("[id]").forEach((item) => item.removeAttribute("id"));
	full
		.querySelectorAll(".line-picked")
		.forEach((item) => item.classList.remove("line-picked"));
	const pre = full.querySelector("pre");
	pre.tabIndex = 0;
	const header = document.createElement("header");
	const label = document.createElement("strong");
	label.textContent = frame.dataset.language || "代码";
	const count = action("selected", "复制所选行");
	count.hidden = true;
	const wrap = action("wrap", "自动换行");
	const numbers = action("lines", "行号");
	wrap.setAttribute("aria-pressed", String(pre.classList.contains("wrap")));
	numbers.setAttribute(
		"aria-pressed",
		String(!full.classList.contains("code-no-lines")),
	);
	header.append(
		label,
		count,
		wrap,
		numbers,
		action("copy", "复制全部"),
		action("download", "下载"),
		action("close", "关闭全屏", "关闭"),
	);
	full.prepend(header);
	wrapper.append(full);
	dialog.append(wrapper);
	dialog.style.setProperty(
		"--reader-code",
		getComputedStyle(frame.querySelector("pre code")).fontSize,
	);
	document.body.append(dialog);
	dialog.addEventListener(
		"close",
		() => {
			dialog.remove();
			if (viewer === dialog) viewer = undefined;
		},
		{ once: true },
	);
	viewer = dialog;
	showArticleDialog(dialog);
	pre.focus({ preventScroll: true });
}

function openMenu(button, frame) {
	const dialog = document.createElement("dialog");
	dialog.className = "article-dialog code-menu";
	dialog.setAttribute("aria-label", "更多代码操作");
	const wrap = action("wrap", "自动换行");
	const numbers = action("lines", "显示行号");
	wrap.setAttribute(
		"aria-pressed",
		String(frame.querySelector("pre").classList.contains("wrap")),
	);
	numbers.setAttribute(
		"aria-pressed",
		String(!frame.classList.contains("code-no-lines")),
	);
	const hint = document.createElement("small");
	hint.textContent = "点行号选行，按住 Shift 可连续选择";
	dialog.append(
		action("fullscreen", "全屏查看"),
		wrap,
		numbers,
		action("download", "下载代码"),
		hint,
	);
	if (publicArticle(frame)) {
		const mark = frame.querySelector('[data-code-action="line-link"]:not([hidden])');
		hint.before(action("find-code", "搜索本文代码"), action("save-code", mark ? "收藏所选行" : "收藏代码块"));
	}
	document.body.append(dialog);
	dialog.addEventListener(
		"close",
		() => {
			dialog.remove();
			if (menu?.dialog === dialog) menu = undefined;
		},
		{ once: true },
	);
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});
	menu = { dialog, frame };
	const rect = button.getBoundingClientRect();
	showArticleDialog(dialog);
	const width = dialog.offsetWidth;
	const height = dialog.offsetHeight;
	dialog.style.left =
		Math.max(8, Math.min(rect.right - width, innerWidth - width - 16)) + "px";
	dialog.style.top =
		Math.max(
			8,
			rect.bottom + height < innerHeight - 16
				? rect.bottom + 6
				: rect.top - height - 6,
		) + "px";
}

export function initCodeTools() {
	document.addEventListener("swup:visit:start", () => {
		menu?.dialog.close();
		viewer?.close();
	});
	document.addEventListener("click", (event) => {
		if (!(event.target instanceof Element)) return;
		const button = event.target.closest("[data-code-action], .copy-btn");
		const gutter = event.target.closest(".ec-line .gutter");
		if (!button && !gutter) return;
		const inMenu = button?.closest(".code-menu");
		const frame = inMenu
			? menu?.frame
			: event.target.closest(".expressive-code .frame");
		if (!frame) return;
		if (gutter) {
			updateSelection(frame, gutter.closest(".ec-line"), event.shiftKey);
			return;
		}
		const pre = frame.querySelector("pre");
		const code = pre?.querySelector("code");
		if (!code) return;
		const name = button.dataset.codeAction;
		if (inMenu) inMenu.close();
		switch (name) {
			case "line-link": {
				const post = publicArticle(frame);
				if (post && button.dataset.anchor)
					void copyText(button, articleLink(post, button.dataset.anchor));
				break;
			}
			case "find-code":
			case "save-code":
				if (publicArticle(frame)) frame.dispatchEvent(new CustomEvent("study:open", {
					bubbles: true, detail: name === "find-code" ? "code" : "save-code",
				}));
				break;
			case "menu":
				openMenu(button, frame);
				break;
			case "fullscreen":
				openViewer(frame);
				break;
			case "expand":
				frame.querySelector(".collapse-toggle-btn")?.click();
				break;
			case "close":
				viewer?.close();
				break;
			case "wrap":
				button.setAttribute(
					"aria-pressed",
					String(pre.classList.toggle("wrap")),
				);
				break;
			case "lines":
				button.setAttribute(
					"aria-pressed",
					String(!frame.classList.toggle("code-no-lines")),
				);
				break;
			case "download":
				download(frame, blockText(code));
				break;
			case "selected":
				void copyText(button, blockText(code, true));
				break;
			default:
				void copyText(button, blockText(code));
		}
	});
}
