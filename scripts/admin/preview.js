import { iconButton } from "./studio.js";

export function createPreview({ form, body, signal, render, showImage, edit }) {
	const pane = form.querySelector(".preview-pane");
	const quick = pane.querySelector(".preview");
	const bar = pane.querySelector(".preview-bar");
	const hint = form.querySelector("#hint");
	const root = document.documentElement;
	let full = false,
		sync = true,
		device = "desktop",
		generation = 0,
		request = 0;
	let frame,
		loading,
		doc,
		observer,
		applying,
		running = false,
		queued = false;
	const sizes = [
		["desktop", "桌面", "desktop-windows-outline"],
		["tablet", "平板", "tablet-android-outline"],
		["mobile", "手机", "phone-android-outline"],
	];
	bar.innerHTML = `<div class="preview-tabs"><button type="button" data-full="false">快速</button>
		<button type="button" data-full="true">博客正文</button></div>
		<div class="preview-tabs preview-sizes" hidden>${sizes
			.map(([key, label, image]) => iconButton(label, image, `data-device="${key}"`))
			.join("")}</div>
		${iconButton("同步滚动", "link", 'id="preview-sync"')}`;

	function display() {
		quick.hidden = full;
		if (frame) frame.hidden = !full;
		bar.querySelector(".preview-sizes").hidden = !full;
		for (const button of bar.querySelectorAll("button")) {
			const enabled =
				button.id === "preview-sync"
					? sync
					: button.dataset.device
						? button.dataset.device === device
						: button.dataset.full === String(full);
			button.setAttribute("aria-pressed", String(enabled));
		}
		if (!pane.hidden) hint.textContent = full ? "点击预览定位原文 · 外部资源已停用" : "快速预览";
	}
	function previewScroller() {
		return full ? doc?.scrollingElement : quick;
	}
	function syncFrom(source) {
		if (applying?.element === source && Math.abs(applying.top - source.scrollTop) < 2) return;
		if (!sync || form.dataset.mode !== "split" || pane.hidden) return;
		cancelAnimationFrame(request);
		request = requestAnimationFrame(() => {
			const dest = source === body ? previewScroller() : body;
			if (!dest || signal.aborted || pane.hidden) return;
			const ratio = source.scrollTop / Math.max(1, source.scrollHeight - source.clientHeight);
			dest.scrollTop = ratio * Math.max(0, dest.scrollHeight - dest.clientHeight);
			applying = { element: dest, top: dest.scrollTop };
		});
	}
	const watch = (target, source = target) =>
		target.addEventListener("scroll", () => syncFrom(source), { signal, passive: true });
	watch(body);
	watch(quick);
	function matchTheme() {
		if (!doc) return;
		const css = getComputedStyle(root);
		doc.documentElement.style.setProperty("--hue", css.getPropertyValue("--hue"));
		const dark = css.colorScheme === "dark";
		doc.documentElement.classList.toggle("dark", dark);
		doc.documentElement.dataset.theme = dark ? "github-dark" : "github-light";
	}
	// The source may wrap many times before the selected paragraph. Measure
	// only on an explicit click, without disturbing native undo or the caret.
	function locateSource(offset) {
		if (body.hidden) edit();
		body.focus({ preventScroll: true });
		body.setSelectionRange(offset, offset);
		const css = getComputedStyle(body);
		const mirror = document.createElement("textarea");
		mirror.setAttribute("aria-hidden", "true");
		mirror.tabIndex = -1;
		mirror.style.cssText =
			"position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;min-height:0;height:1px;overflow:hidden;border:0;box-sizing:border-box;";
		for (const prop of [
			"font",
			"line-height",
			"letter-spacing",
			"word-spacing",
			"tab-size",
			"padding",
			"white-space",
			"overflow-wrap",
			"word-break",
		]) {
			mirror.style.setProperty(prop, css.getPropertyValue(prop));
		}
		mirror.style.width = body.clientWidth + "px";
		mirror.value = body.value.slice(0, offset) + "·";
		document.body.append(mirror);
		const y = mirror.scrollHeight - parseFloat(css.lineHeight) - parseFloat(css.paddingBottom);
		mirror.remove();
		cancelAnimationFrame(request);
		body.scrollTop = y - body.clientHeight / 3;
		applying = { element: body, top: body.scrollTop };
	}
	function setupFrame() {
		if (loading) return loading;
		loading = new Promise((resolve, reject) => {
			frame = document.createElement("iframe");
			frame.title = "博客正文预览";
			frame.sandbox = "allow-same-origin";
			frame.src = "/article-frame";
			frame.dataset.width = device;
			frame.onload = () => {
				if (signal.aborted) return resolve();
				doc = frame.contentDocument;
				if (!doc?.querySelector("article")) return reject(new Error("预览框架加载失败"));
				watch(doc, doc.scrollingElement);
				observer = new MutationObserver(matchTheme);
				observer.observe(root, { attributes: true, attributeFilter: ["style", "data-theme"] });
				matchMedia("(prefers-color-scheme: dark)").addEventListener("change", matchTheme, { signal });
				matchTheme();
				doc.addEventListener(
					"click",
					event => {
						const anchor = event.target.closest("[data-source-offset]");
						if (!anchor || !doc.getSelection().isCollapsed || doc.articleSource !== body.value) return;
						const offset = Number(anchor.dataset.sourceOffset);
						if (!Number.isInteger(offset) || offset < 0 || offset > body.value.length) return;
						locateSource(offset);
					},
					{ signal },
				);
				resolve();
			};
			pane.append(frame);
		});
		return loading;
	}
	async function refresh() {
		if (signal.aborted || pane.hidden) return;
		const seq = ++generation;
		if (running) {
			queued = true;
			return;
		}
		running = true;
		const source = body.value;
		const active = () => !signal.aborted && seq === generation && !pane.hidden && source === body.value;
		try {
			display();
			bar.setAttribute("aria-busy", "true");
			const [result] = await Promise.all([render(source, full), full && setupFrame()]);
			if (!active()) return;
			const area = full ? doc.querySelector("article") : quick;
			const scroll = previewScroller();
			const top = scroll.scrollTop;
			if (full) {
				doc.articleSource = source;
				const css = doc.querySelector("#ec");
				if (result.styles && css.textContent !== result.styles) css.textContent = result.styles;
			}
			area.innerHTML = result.html || "<p>还没有正文</p>";
			for (const img of area.querySelectorAll("img[data-image]")) void showImage(img, img.dataset.image);
			scroll.scrollTop = top;
			applying = undefined;
			syncFrom(body);
		} catch (error) {
			if (active()) {
				if (frame) frame.hidden = true;
				quick.hidden = false;
				quick.textContent = error.message;
			}
		} finally {
			running = false;
			bar.removeAttribute("aria-busy");
			if (queued) {
				queued = false;
				void refresh();
			}
		}
	}
	bar.onclick = event => {
		const button = event.target.closest("button");
		if (!button) return;
		if (button.dataset.device) {
			device = button.dataset.device;
			if (frame) frame.dataset.width = device;
		} else if (button.id === "preview-sync") {
			sync = !sync;
			applying = undefined;
			syncFrom(body);
		} else {
			full = button.dataset.full === "true";
			void refresh();
		}
		display();
	};
	signal.addEventListener(
		"abort",
		() => {
			observer?.disconnect();
			cancelAnimationFrame(request);
		},
		{ once: true },
	);
	return { refresh };
}
