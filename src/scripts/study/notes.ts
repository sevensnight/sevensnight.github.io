import { showArticleDialog } from "../article-dialog";
import { copyText } from "../clipboard";
import { articleLink } from "../../utils/reading-anchor";
import { articleMarks, bookmark, type Bookmark, writeMark } from "./library";
import { passageAnchor, passageRange } from "./locations";
import styles from "../../styles/study.css?inline";

// An ordinary CSS import is hoisted into every Astro page, even for a
// dynamic module. Add the styles together with the first reader interaction.
if (!document.querySelector("style[data-study-ui]")) {
	const sheet = document.createElement("style");
	sheet.dataset.studyUi = "";
	sheet.textContent = styles;
	// Swup updates <head> on every visit. Keep the lazy sheet outside its swap regions.
	document.body.append(sheet);
}

export const storageError = "无法保存到此浏览器，请检查站点存储权限或剩余空间。";
export const labels = { passage: "划线", heading: "章节", code: "代码", formula: "公式", image: "图片" };

export function message(text: string) {
	document.querySelector(".study-toast")?.remove();
	const status = document.createElement("div");
	status.className = "study-toast";
	status.role = "status";
	status.textContent = text;
	document.body.append(status);
	window.setTimeout(() => status.remove(), 2500);
}

export async function removeMark(mark: Bookmark) {
	if (!confirm("删除这条" + labels[mark.type] + "标记和笔记？")) return false;
	await writeMark(mark, true);
	return true;
}

export async function editMark(mark: Bookmark, edit = true) {
	const prior = (await articleMarks(mark.path)).find(item => item.id === mark.id);
	if (!edit && !prior) {
		await writeMark(mark);
		message(mark.type === "passage" ? "已划线，保存在本机阅读中心" : "已收藏到阅读中心");
		return true;
	}
	const dialog = document.createElement("dialog");
	dialog.className = "article-dialog study-note";
	dialog.setAttribute("aria-label", "编辑笔记");
	dialog.innerHTML = `<form><header><strong></strong><button type="button" data-close>取消</button></header>
		<blockquote></blockquote><textarea aria-label="笔记" maxlength="6000" rows="5" placeholder="记录想法，或只保存位置…"></textarea>
		<p role="alert"></p><footer><button type="button" data-remove>删除</button>
		<button type="submit" class="btn-regular">保存笔记</button></footer></form>`;
	dialog.querySelector("strong")!.textContent = labels[mark.type] + "笔记";
	dialog.querySelector("blockquote")!.textContent = mark.label;
	const input = dialog.querySelector("textarea")!;
	input.value = prior?.note ?? mark.note;
	const remove = dialog.querySelector<HTMLButtonElement>("[data-remove]")!;
	remove.hidden = !prior;
	const cancel = () => dialog.close();
	const result = new Promise<boolean>(resolve => {
		dialog.addEventListener(
			"close",
			() => {
				document.removeEventListener("swup:visit:start", cancel);
				dialog.remove();
				resolve(dialog.returnValue === "saved");
			},
			{ once: true },
		);
	});
	document.addEventListener("swup:visit:start", cancel, { once: true });
	dialog.querySelector<HTMLButtonElement>("[data-close]")!.onclick = cancel;
	const save = async (deleting: boolean) => {
		try {
			if (deleting) {
				if (!prior || !(await removeMark(prior))) return;
			} else await writeMark({ ...mark, note: input.value.trim() });
			dialog.close("saved");
		} catch {
			dialog.querySelector("p")!.textContent = storageError;
		}
	};
	remove.onclick = () => {
		void save(true);
	};
	dialog.querySelector("form")!.onsubmit = event => {
		event.preventDefault();
		void save(false);
	};
	document.body.append(dialog);
	showArticleDialog(dialog);
	input.focus();
	return result;
}

export function mountNotes(body: HTMLElement, path: string, signal: AbortSignal) {
	let saved: Array<{ range: Range; item: Bookmark }> = [];
	let generation = 0;
	const clear = () => {
		CSS.highlights?.delete("reading-saved");
		for (const target of body.querySelectorAll(".reading-fallback"))
			target.classList.remove("reading-fallback");
		saved = [];
	};
	async function paint() {
		const current = ++generation;
		const marks = await articleMarks(path);
		if (signal.aborted || current !== generation) return;
		clear();
		for (const item of marks) {
			if (item.type !== "passage") continue;
			const range = passageRange(body, item.anchor);
			if (range) saved.push({ range, item });
		}
		if (!saved.length) return;
		if (typeof Highlight === "function" && CSS.highlights) {
			const marks = new Highlight();
			for (const { range } of saved) marks.add(range);
			CSS.highlights.set("reading-saved", marks);
		} else
			for (const { range } of saved)
				range.startContainer.parentElement?.classList.add("reading-fallback");
	}
	const repaint = () => {
		void paint().catch(() => message(storageError));
	};
	repaint();
	document.addEventListener("study:marks", repaint, { signal });
	body.addEventListener(
		"click",
		event => {
			if (
				!saved.length ||
				!getSelection()?.isCollapsed ||
				!(event.target instanceof Element) ||
				event.target.closest("a,button,pre,.katex")
			)
				return;
			const { clientX: x, clientY: y } = event;
			for (const { range, item } of saved) {
				if (!range.intersectsNode(event.target)) continue;
				if (
					![...range.getClientRects()].some(
						r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom,
					)
				)
					continue;
				void editMark(item).catch(() => message(storageError));
				break;
			}
		},
		{ signal },
	);
	signal.addEventListener("abort", clear, { once: true });
}

export function selectionTools(post: HTMLElement, body: HTMLElement, signal: AbortSignal) {
	const selection = window.getSelection();
	if (!selection?.rangeCount || selection.isCollapsed || signal.aborted || !body.isConnected) return;
	const range = selection.getRangeAt(0).cloneRange();
	if (
		!body.contains(range.commonAncestorContainer) ||
		range.startContainer.parentElement?.closest("pre,button,.katex,.expressive-code") ||
		range.endContainer.parentElement?.closest("pre,button,.katex,.expressive-code")
	)
		return;
	const point = passageAnchor(body, range);
	if (!point) return;
	const bar = document.createElement("div");
	bar.className = "study-float";
	bar.setAttribute("role", "toolbar");
	bar.setAttribute("aria-label", "选中文字");
	bar.innerHTML = `<button type="button" data-do="copy">复制</button><button type="button" data-do="link">复制链接</button>
		<button type="button" data-do="mark">划线</button><button type="button" data-do="note">笔记</button>`;
	const events = new AbortController();
	const close = () => {
		events.abort();
		bar.remove();
		signal.removeEventListener("abort", close);
	};
	signal.addEventListener("abort", close, { once: true });
	const opts = { signal: events.signal };
	const position = () => {
		const rect = range.getBoundingClientRect();
		if (rect.top >= innerHeight || rect.bottom < 0) return close();
		const left = Math.max(
			8,
			Math.min(innerWidth - bar.offsetWidth - 8, rect.left + (rect.width - bar.offsetWidth) / 2),
		);
		const top =
			rect.top >= bar.offsetHeight + 14
				? rect.top - bar.offsetHeight - 9
				: Math.min(innerHeight - bar.offsetHeight - 10, rect.bottom + 10);
		bar.style.transform = `translate3d(${Math.round(left)}px,${Math.round(top)}px,0)`;
	};
	bar.addEventListener("mousedown", event => event.preventDefault(), opts);
	bar.addEventListener(
		"click",
		async event => {
			const button = (event.target as Element).closest<HTMLButtonElement>("button");
			if (!button) return;
			const key = button.dataset.do;
			if (key === "copy" || key === "link") {
				const copied = await copyText(
					button,
					key === "copy" ? point.label : articleLink(post, point.anchor),
				);
				if (copied) message(key === "copy" ? "已复制选中文字" : "已复制段落链接");
			} else {
				selection.removeAllRanges();
				try {
					await editMark(
						bookmark(post.dataset.articleUrl!, "passage", point.anchor, point.label),
						key === "note",
					);
				} catch {
					message(storageError);
				}
			}
			close();
		},
		opts,
	);
	document.addEventListener("selectionchange", close, opts);
	document.addEventListener(
		"keydown",
		e => {
			if (e.key === "Escape") close();
		},
		opts,
	);
	document.addEventListener(
		"pointerdown",
		e => {
			if (!bar.contains(e.target as Node)) close();
		},
		opts,
	);
	window.addEventListener("resize", close, opts);
	let frame = 0;
	window.addEventListener(
		"scroll",
		() => {
			if (!frame)
				frame = requestAnimationFrame(() => {
					frame = 0;
					if (bar.isConnected) position();
				});
		},
		{ ...opts, passive: true },
	);
	document.body.append(bar);
	position();
	return close;
}
