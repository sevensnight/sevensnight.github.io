import { btn, dialog, escapeHTML as escape, icon, iconButton } from "./studio.js";
import { openFrame, reviewLayout, rules, showLocation, sizes } from "./layout-measure.js";

const tabs = [["all", "全部"], ...sizes.map(({ width }) => [String(width), width]), ["large", "大字"]];
const hits = (sample, filter) => filter === "all" || (filter === "large" ? sample.large : String(sample.width) === filter);

async function previewIssue(item, sample, result, showImage, locate, signal) {
	const controller = new AbortController();
	const box = dialog("第 " + item.line + " 行 · " + rules[item.kind][0],
		`<div class="audit-devices">
			<div class="preview-tabs">${sizes.map(({ width }) => `<button type="button" data-width="${width}">${width}</button>`).join("")}</div>
			<label><input id="audit-large" type="checkbox">140% 字号</label>
		</div><div id="audit-frame"></div>`,
		btn("audit-locate", "定位原文", "edit-note", "primary"), true);
	const stop = () => box.close();
	signal.addEventListener("abort", stop, { once: true });
	box.addEventListener("close", () => {
		controller.abort();
		signal.removeEventListener("abort", stop);
	}, { once: true });
	box.querySelector("#audit-locate").onclick = () => {
		box.close();
		locate(item);
	};
	const host = box.querySelector("#audit-frame");
	const large = box.querySelector("#audit-large");
	large.checked = !!sample?.large;
	let size = sample || sizes[1];
	try {
		const { frame, article } = await openFrame(host, result, controller.signal, showImage, true);
		const display = async () => {
			for (const button of box.querySelectorAll("[data-width]"))
				button.setAttribute("aria-pressed", String(Number(button.dataset.width) === size.width));
			await showLocation(frame, article, item, size, large.checked);
			host.scrollLeft = (host.scrollWidth - host.clientWidth) / 2;
		};
		for (const button of box.querySelectorAll("[data-width]")) button.onclick = () => {
			size = sizes.find(s => s.width === Number(button.dataset.width));
			void display();
		};
		large.onchange = display;
		await display();
	} catch (error) {
		if (!controller.signal.aborted) host.textContent = error.message;
	}
}

export function createLayoutCheck({ form, body, signal, api, showImage, locate, close }) {
	const panel = form.querySelector("#layout-panel");
	const q = selector => panel.querySelector(selector);
	panel.innerHTML = `<div class="options-title"><h2>文章排版检查</h2>
		<div>${iconButton("重新检查", "sync", 'id="audit-recheck"')}${iconButton("收起排版检查", "close", 'id="audit-close"')}</div></div>
		<div class="options-body">
			<div class="preview-tabs audit-tabs" role="group" aria-label="筛选排版问题">
				${tabs.map(([key, label]) => `<button type="button" data-screen="${key}">${label}</button>`).join("")}
			</div>
			<p id="audit-status" role="status"></p>
			<div id="audit-summary"></div>
			<div id="audit-results"></div>
			<p class="audit-info">检查 320、390、768、1440 像素下的正文栏和 140% 字号。建议仅供参考，不会改写原文。</p>
		</div>`;
	const ignored = new Set();
	const status = q("#audit-status");
	const summary = q("#audit-summary");
	const results = q("#audit-results");
	const button = form.querySelector("#layout-check");
	let filter = "all", limit = 24, current, previous, request, timer;
	const keyOf = item => item.kind + ":" + item.lineText + ":" + item.occurrence;
	const match = item => !item.cases.length || item.cases.some(c => hits(c, filter));

	function draw() {
		if (!current) return;
		const filtered = current.issues.filter(match);
		const issues = filtered.filter(item => !ignored.has(keyOf(item)));
		const severe = issues.filter(item => item.serious).length;
		const n = filtered.length - issues.length;
		const removed = previous ? [...previous].filter(key => !current.keys.has(key)).length : 0;
		const added = previous && current.issues.filter(item => !previous.has(keyOf(item))).length;
		for (const tab of panel.querySelectorAll("[data-screen]"))
			tab.setAttribute("aria-pressed", String(tab.dataset.screen === filter));
		status.textContent = previous ? `与上次相比，已消除 ${removed} 处，新增 ${added} 处。` : "已检查 4 种屏宽 × 2 档字号";
		summary.innerHTML = `<span class="${severe ? "audit-alert" : ""}">${icon(severe ? "error-outline" : "check-circle")}${severe} 处需复核</span>
			<span>${issues.length - severe} 条建议</span>
			${n ? `<button type="button" data-reset>恢复忽略 (${n})</button>` : ""}`;
		results.innerHTML = issues.slice(0, limit).map((item, index) => {
			const [title, hint] = rules[item.kind];
			const widths = [...new Set(item.cases.map(s => s.width))];
			const scope = widths.length ? widths.join(" / ") + " px" + (item.cases.every(s => s.large) ? " · 140%" : "") : "所有尺寸";
			return `<section class="audit-row" data-kind="${item.kind}">
				<div><h3 class="${item.serious ? "audit-alert" : ""}">${title}</h3><small>第 ${item.line} 行</small></div>
				<p>${hint}</p><small>${scope}</small>
				<div class="audit-actions"><button type="button" data-locate="${index}">定位原文</button>
				<button type="button" data-inspect="${index}">查看预览</button>
				<button type="button" data-ignore="${index}">忽略此项</button></div></section>`;
		}).join("") || `<p class="audit-ok">${icon("check-circle")}当前筛选下没有待复核项</p>`;
		if (issues.length > limit) results.insertAdjacentHTML("beforeend", btn("audit-more", "继续查看", "keyboard-arrow-down"));
		results.onclick = event => {
			if (body.value !== current.source) return;
			const target = event.target.closest("button");
			if (!target) return;
			const { ignore, inspect, locate: at } = target.dataset;
			if (at != null) locate(issues[at]);
			else if (inspect != null) {
				const item = issues[inspect];
				void previewIssue(item, item.cases.find(c => hits(c, filter)), current.result, showImage, locate, signal);
			} else if (ignore != null) {
				ignored.add(keyOf(issues[ignore]));
				draw();
			} else if (target.id === "audit-more") {
				limit += 24;
				draw();
			}
		};
	}
	summary.onclick = event => {
		if (!event.target.closest("[data-reset]")) return;
		ignored.clear();
		draw();
	};
	q(".audit-tabs").onclick = event => {
		const key = event.target.closest("button")?.dataset.screen;
		if (!key) return;
		filter = key;
		limit = 24;
		draw();
	};

	function cancel() {
		clearTimeout(timer);
		request?.abort();
	}
	async function check() {
		cancel();
		if (signal.aborted || panel.hidden) return;
		const controller = new AbortController();
		request = controller;
		const source = body.value;
		panel.setAttribute("aria-busy", "true");
		status.textContent = "正在排版…";
		results.inert = true;
		try {
			const result = await api("preview", { body: source, full: true, checkLayout: true }, controller.signal);
			controller.signal.throwIfAborted();
			const issues = await reviewLayout({ source, result, signal: controller.signal, showImage,
				progress: s => { status.textContent = `正在检查 ${s.width} px · ${s.large ? 140 : 100}%`; } });
			controller.signal.throwIfAborted();
			if (source !== body.value) return;
			const lines = source.split("\n");
			const occurrences = new Map();
			for (const item of issues) {
				const text = lines[item.line - 1].trim();
				item.lineText = text;
				const key = item.kind + ":" + text;
				item.occurrence = occurrences.get(key) || 0;
				occurrences.set(key, item.occurrence + 1);
			}
			previous = current?.keys;
			current = { source, issues, result, keys: new Set(issues.map(keyOf)) };
			limit = 24;
			draw();
		} catch (error) {
			if (!controller.signal.aborted) {
				status.textContent = "检查中断，原文已保留";
				summary.textContent = "";
				results.textContent = error.message;
			}
		} finally {
			if (request === controller) {
				panel.removeAttribute("aria-busy");
				results.inert = false;
			}
		}
	}
	function hide() {
		cancel();
		panel.hidden = true;
		button.setAttribute("aria-expanded", "false");
	}
	body.addEventListener("input", () => {
		if (panel.hidden) return;
		cancel();
		status.textContent = "内容已改变，等待重新检查…";
		results.inert = true;
		timer = setTimeout(check, 900);
	}, { signal });
	q("#audit-recheck").onclick = check;
	q("#audit-close").onclick = close;
	signal.addEventListener("abort", cancel, { once: true });
	return { hide, show() {
		panel.hidden = false;
		button.setAttribute("aria-expanded", "true");
		q(".options-body").scrollTop = 0;
		void check();
	} };
}

// Only display blocking layout risks in the confirmation step. Editorial
// suggestions belong to the writer, and do not prevent a publish.
export async function reviewPublication({ api, details, paths, signal, status }) {
	const warnings = [];
	let checked = 0;
	for (const [i, path] of paths.entries()) {
		if (signal.aborted) return "";
		status.textContent = "正在核对文章排版 " + (i + 1) + " / " + paths.length;
		try {
			const { source } = await api("publishLayout", { token: details.token, path }, signal);
			if (source == null) continue;
			const result = await api("preview", { body: source, full: true, checkLayout: true }, signal);
			const showImage = async (img, src) => {
				// Always use local previews. Markdown cannot cause a remote fetch.
				if (!src || /^(?:[a-z]+:|\/\/)/i.test(src)) return;
				try {
					const id = path.slice("src/content/posts/".length);
					const data = await api("postImage", { id, src: src.split(/[?#]/, 1)[0] }, signal);
					if (img.isConnected) img.src = data.src;
				} catch { signal.throwIfAborted(); }
			};
			const issues = await reviewLayout({ source, result, signal, showImage });
			checked++;
			const severe = issues.filter(item => item.serious);
			const missing = issues.filter(item => item.kind === "missing").length;
			if (missing) warnings.push(escape(path) + " · " + missing + " 处本地图片无法预览，请复核附件");
			if (severe.length) warnings.push(escape(path) + " · " + severe.length + " 处需复核<br>" +
				severe.slice(0, 5).map(item => "第 " + item.line + " 行 " + rules[item.kind][0]).join("、"));
		} catch {
			if (!signal.aborted) warnings.push(escape(path) + " · 无法完成排版检查，请手动预览");
		}
	}
	if (warnings.length) return warnings.join("<br>");
	return checked ? "已核对 " + checked + " 篇文章的排版，未检测到严重裁切或越界。" : "本次没有需要检查排版的公开文章。";
}
