// Apply the saved appearance before the stylesheet paints. Theme messages contain
// only a hue; the editor session, content and write API never leave this page.
(() => {
	const root = document.documentElement;
	const key = "sn-editor:palette";
	const names = { site: "项目默认", preview: "本地预览", online: "线上博客", manual: "后台自选" };
	const valid = value => Number.isInteger(value) && value >= 0 && value <= 360;
	let site = JSON.parse(root.dataset.siteTheme);
	let saved;
	try {
		root.dataset.theme = localStorage.getItem("sn-editor:theme") || "auto";
		saved = JSON.parse(localStorage.getItem(key));
	} catch { /* Browser storage is optional. */ }

	function preferred(config, cached) {
		if (!config.fixed) {
			const matches = cached?.base === config.hue && valid(cached.hue) && Object.hasOwn(names, cached.source);
			if (valid(config.preview) && (!matches || config.time > cached.time))
				return { base: config.hue, hue: config.preview, source: "preview", time: config.time };
			if (matches) return cached;
		}
		return { base: config.hue, hue: config.hue, source: "site", time: 0 };
	}

	let color = preferred(site, saved);
	root.style.setProperty("--hue", String(color.hue));
	root.toggleAttribute("data-fixed-color", site.fixed);

	document.addEventListener("DOMContentLoaded", () => {
		const $ = id => document.getElementById(id);
		const panel = $("hue-panel");
		const visit = document.querySelector(".visit");
		const slider = $("hue");
		const note = $("sync-note");
		const help = note.textContent;
		let frame, saveTimer, connecting, linked;

		function render() {
			frame = 0;
			if (saveTimer && !root.hasAttribute("data-adjusting-hue")) root.setAttribute("data-adjusting-hue", "");
			root.style.setProperty("--hue", String(color.hue));
			slider.value = color.hue;
			panel.querySelector("output").textContent = color.hue + "°";
			$("color-source").textContent = names[color.source];
			$("palette").title = "主题色 · " + color.hue + "°";
			$("reset-hue").disabled = color.source === "site";
		}

		function persist() {
			clearTimeout(saveTimer);
			saveTimer = 0;
			root.removeAttribute("data-adjusting-hue");
			try { localStorage.setItem(key, JSON.stringify(color)); } catch { /* Use in-memory state. */ }
		}

		function apply(next, remember = true) {
			if (next.hue === color.hue && next.source === color.source && next.base === color.base) return;
			color = next;
			if (!frame) frame = requestAnimationFrame(render);
			clearTimeout(saveTimer);
			saveTimer = remember ? setTimeout(persist, 140) : 0;
			if (!remember) root.removeAttribute("data-adjusting-hue");
		}

		function select(hue, source) {
			if (!site.fixed && valid(hue)) apply({ base: site.hue, hue, source, time: Date.now() });
		}

		render();
		slider.oninput = () => select(slider.valueAsNumber, "manual");
		$("reset-hue").onclick = () => select(site.hue, "site");
		window.addEventListener("pagehide", () => { if (saveTimer) persist(); });
		window.addEventListener("storage", event => {
			if (event.key !== key || !event.newValue) return;
			try {
				const stored = JSON.parse(event.newValue);
				if (stored?.time >= color.time && stored.base === site.hue) apply(preferred(site, stored), false);
			} catch { /* Ignore malformed preferences. */ }
		});

		// Follow configuration and the optional local Vite server without polling.
		function updateSite(event) {
			const config = JSON.parse(event.data);
			if (!valid(config.hue)) return;
			if (config.fixed || config.fixed !== site.fixed) {
				if (panel.matches(":popover-open")) panel.hidePopover();
				root.toggleAttribute("data-fixed-color", config.fixed);
			}
			site = config;
			apply(preferred(site, color));
		}
		function listen() {
			if ("SharedWorker" in window) {
				try {
					const worker = new SharedWorker("/theme-worker.js");
					worker.port.onmessage = updateSite;
					window.addEventListener("pagehide", () => {
						worker.port.postMessage("close");
						worker.port.close();
					}, { once: true });
					return;
				} catch { /* Some browsers restrict shared workers in private windows. */ }
			}
			const stream = new EventSource("/theme-events");
			stream.onmessage = updateSite;
			window.addEventListener("pagehide", () => stream.close(), { once: true });
		}
		listen();
		window.addEventListener("pageshow", event => { if (event.persisted) listen(); });

		// A user gesture opens one trusted tab. The tab never receives an opener.
		// Stop the short handshake when the blog answers, closes or times out.
		function pair(origin, source) {
			const tab = window.open("about:blank", "_blank");
			if (!tab) {
				note.textContent = "浏览器拦截了新标签页，请允许本页打开弹窗后重试。";
				return false;
			}
			tab.opener = null;
			tab.location.replace(origin + "/#sn-link-color");
			clearTimeout(connecting);
			linked = { tab, origin, source };
			note.textContent = "正在连接" + names[source] + "…";
			const deadline = Date.now() + 12000;
			function request() {
				if (tab.closed || Date.now() >= deadline) {
					linked = undefined;
					note.textContent = tab.closed ? help : source === "online"
						? "线上博客未响应。请确认已发布支持联动的版本。"
						: "未连接到本地预览，请先运行 pnpm dev。";
					return;
				}
				tab.postMessage("sn:link-color", origin);
				connecting = setTimeout(request, 350);
			}
			connecting = setTimeout(request, 250);
			return true;
		}

		$("pair-preview").onclick = () => pair("http://localhost:3000", "preview");
		$("pair-site").onclick = () => pair(visit.origin, "online");
		visit.addEventListener("click", event => {
			if (site.fixed || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
			if (pair(visit.origin, "online")) event.preventDefault();
		});
		window.addEventListener("message", event => {
			if (!linked || event.source !== linked.tab || event.origin !== linked.origin ||
				event.data?.type !== "sn:color" || !valid(event.data.hue)) return;
			clearTimeout(connecting);
			if (connecting) {
				connecting = 0;
				note.textContent = "已连接" + names[linked.source] + "，请保留联动标签页。";
			}
			select(event.data.hue, linked.source);
		});
		function checkTab() {
			if (linked?.tab.closed) {
				clearTimeout(connecting);
				linked = undefined;
				note.textContent = help;
			}
		}
		panel.addEventListener("toggle", checkTab);
		window.addEventListener("focus", checkTab);
	});
})();
