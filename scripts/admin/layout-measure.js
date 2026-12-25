import { syncArticleTheme } from "./studio.js";

// Reference widths of the normal, non-focus article grid including its
// sidebar(s), card and gutters. The iframe itself has the device's viewport
// so media queries are evaluated for that device, not for the editor panel.
export const sizes = [
	{ width: 320, column: 247, root: 14 },
	{ width: 390, column: 317, root: 14 },
	{ width: 768, column: 351, root: 16 },
	{ width: 1440, column: 727, root: 16 },
];
const frameTick = () => new Promise(resolve => requestAnimationFrame(resolve));

export const rules = {
	clipped: ["正文裁切", "内容被容器截断，检查固定高度和溢出样式。", true],
	overflow: ["内容越界", "这一段超出正文栏。检查固定宽度或无法换行的长串。", true],
	image: ["图片越界", "请缩小图片的固定尺寸，或取消最小宽度限制。", true],
	table: ["表格越界", "有列超出正文区域，建议缩短表头或拆分宽表。", true],
	math: ["公式越界", "公式超出正文区域，建议分行显示。", true],
	font: ["字体未生效", "检查正文字体文件和局部字体覆盖。", true],
	broken: ["异常断行", "短标识符分成了两行，试着移到下一句或缩短前文。"],
	scroll: ["横向滚动", "表格或公式可以横向滚动。可考虑分行或拆列以便手机阅读。"],
	missing: ["图片未载入", "无法测量这张本地图片，检查路径或附件。"],
	notation: ["普通文字用了公式", "数字、单个字母或文字可用普通正文。若是数学变量，可保留。"],
	mixed: ["公式与代码混排", "同一概念尽量保持一种写法。变量用公式，程序标识符用代码。"],
	bullets: ["连续使用圆点", "如果这些句子有先后关系，可以改为步骤或合并成段落。"],
	dense: ["行内代码过密", "只保留需要按原样输入的标识符，减少连续色块。"],
	parameters: ["参数说明挤在一起", "建议按参数拆行，或用参数表分别说明含义和默认值。"],
};

function setViewport(frame, size, large) {
	frame.width = String(size.width);
	const root = frame.contentDocument.documentElement;
	root.style.fontSize = size.root + "px";
	root.style.setProperty("--audit-column", size.column + "px");
	root.style.setProperty("--reader-size", large ? "1.4rem" : "1rem");
}

export async function openFrame(host, result, signal, showImage, visible = false) {
	signal.throwIfAborted();
	const frame = document.createElement("iframe");
	frame.className = visible ? "audit-preview" : "audit-meter";
	frame.sandbox = "allow-same-origin";
	frame.title = visible ? "问题位置预览" : "离屏排版检测";
	frame.width = "390";
	if (!visible) {
		frame.tabIndex = -1;
		frame.setAttribute("aria-hidden", "true");
	}
	const ready = new Promise((resolve, reject) => {
		frame.onload = resolve;
		frame.onerror = () => reject(new Error("检查框架加载失败"));
		signal.addEventListener("abort", () => {
			frame.remove();
			reject(signal.reason);
		}, { once: true });
	});
	frame.src = "/article-frame";
	host.append(frame);
	await ready;
	signal.throwIfAborted();
	const doc = frame.contentDocument;
	const article = doc?.querySelector("article");
	if (!article) throw new Error("预览框架不可用");
	doc.documentElement.classList.add("layout-audit");
	syncArticleTheme(doc, signal, visible);
	doc.querySelector("#ec").textContent = result.styles;
	article.innerHTML = result.html;
	for (const detail of article.querySelectorAll("details")) detail.open = true;
	const images = [...article.querySelectorAll("img[data-image]")];
	// No remote URLs enter the frame. Local thumbnails use the editor's
	// existing object URL cache. Keep image work bounded for large galleries.
	for (let i = 0; i < images.length; i += 4) {
		signal.throwIfAborted();
		await Promise.all(images.slice(i, i + 4).map(async img => {
			if (!showImage) return;
			await showImage(img, img.dataset.image);
			if (img.src) await img.decode().catch(() => {});
		}));
	}
	signal.throwIfAborted();
	const fonts = ['16px "龚帆乐淘体"', '16px "Candy Beans"'];
	const loaded = await Promise.all(fonts.map(font => doc.fonts.load(font, "Aa文字").catch(() => [])));
	await doc.fonts.ready;
	signal.throwIfAborted();
	return { frame, article, fonts: loaded.every(items => items.some(face => face.status === "loaded")) };
}

function collect(article, report, showImage) {
	const blocks = [...article.querySelectorAll("[data-source-offset]")].filter(el =>
		!el.matches("tr,.expressive-code,blockquote,ul,ol") && !el.closest("pre,.expressive-code"));
	const codes = [...article.querySelectorAll("p code,li code,td code")].filter(el =>
		!el.closest("pre,.expressive-code") && /^[\p{L}\d_./+:-]{2,32}$/u.test(el.textContent));
	const doc = article.ownerDocument;
	const css = node => doc.defaultView.getComputedStyle(node);
	const offset = el => Number(el.closest("[data-source-offset]")?.dataset.sourceOffset) || 0;
	const fontRule = blocks.find(el => el.matches("p,li") && !/龚帆乐淘体/.test(css(el).fontFamily));
	if (fontRule) report("font", offset(fontRule));
	if (showImage) {
		for (const img of blocks.filter(el => el.matches("img") && !el.naturalWidth)) report("missing", offset(img));
	}
	const range = doc.createRange();
	return () => {
		const bounds = article.getBoundingClientRect();
		for (const el of blocks) {
			const rect = el.getBoundingClientRect();
			if (!rect.width || !rect.height) continue;
			const type = el.matches("img") ? "image" : el.matches("table") ? "table" : el.matches(".katex-display") ? "math" : "overflow";
			const parent = el.closest(".table-wrapper,.katex-display");
			if (parent && parent.scrollWidth > parent.clientWidth + 2 && /scroll|auto/.test(css(parent).overflowX)) {
				if (type === "table" || type === "math") report("scroll", offset(el));
				continue;
			}
			const outside = rect.left < bounds.left - 2 || rect.right > bounds.right + 2;
			const spills = el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2;
			if (outside || spills) report(type, offset(el));
			else if (el.clientHeight && el.scrollHeight > el.clientHeight + 2 && /hidden|clip/.test(css(el).overflowY))
				report("clipped", offset(el));
		}
		for (const code of codes) {
			range.selectNodeContents(code);
			const lines = range.getClientRects();
			if (lines.length > 1 && lines[lines.length - 1].top - lines[0].top > 5) report("broken", offset(code));
		}
	};
}

// Reflow a single inert copy, yielding between sizes. Never mount a second
// copy of the whole post beside each device width or retain it after checking.
export async function reviewLayout({ source, result, signal, showImage, progress }) {
	const controller = new AbortController();
	const stop = () => controller.abort();
	signal.addEventListener("abort", stop, { once: true });
	try {
		signal.throwIfAborted();
		const map = new Map();
		const starts = [0];
		for (let i = 0; i < source.length; i++) if (source[i] === "\n") starts.push(i + 1);
		let sample;
		function report(kind, offset) {
			if (!Number.isInteger(offset) || offset < 0 || offset > source.length || !Object.hasOwn(rules, kind)) return;
			let low = 0, high = starts.length;
			while (low < high) {
				const mid = (low + high) >>> 1;
				if (starts[mid] <= offset) low = mid + 1;
				else high = mid;
			}
			const id = kind + ":" + low;
			if (!map.has(id)) map.set(id, { kind, offset, line: low, cases: [], serious: !!rules[kind][2] });
			const item = map.get(id);
			if (sample && !item.cases.includes(sample)) item.cases.push(sample);
		}
		for (const issue of result.issues ?? []) report(issue.kind, issue.offset);
		const { frame, article, fonts } = await openFrame(document.body, result, controller.signal, showImage);
		if (!fonts) report("font", 0);
		const check = collect(article, report, showImage);
		for (const size of sizes) {
			for (const large of [false, true]) {
				signal.throwIfAborted();
				sample = { ...size, large };
				progress?.(sample);
				setViewport(frame, size, large);
				await frameTick();
				signal.throwIfAborted();
				check();
			}
		}
		return [...map.values()].sort((a, b) => b.serious - a.serious || a.line - b.line);
	} finally {
		stop();
		signal.removeEventListener("abort", stop);
	}
}

export async function showLocation(frame, article, item, size, large) {
	setViewport(frame, size, large);
	await frameTick();
	if (!frame.isConnected) return;
	article.querySelector(".layout-target")?.classList.remove("layout-target");
	let target;
	for (const el of article.querySelectorAll("[data-source-offset]")) {
		if (Number(el.dataset.sourceOffset) <= item.offset) target = el;
	}
	target ??= article.firstElementChild;
	target?.classList.add("layout-target");
	target?.scrollIntoView({ block: "center", behavior: "instant" });
}
