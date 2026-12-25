// Shared with the sandboxed article preview. All nodes belong to the article's
// document, which can be different from the module's own window.
const lineSelector = "pre .ec-line:not(summary *)";
const markerSelector = "button.code-note-marker";

export function mountCodeNotes(body, signal) {
	if (signal.aborted || !body.isConnected) return;
	const doc = body.ownerDocument;
	const win = doc.defaultView;
	const groups = new Map();
	const markers = new WeakMap();
	const make = (name, cls) => {
		const el = doc.createElement(name);
		el.className = cls;
		return el;
	};

	for (const notes of body.querySelectorAll("aside.code-notes")) {
		const block = notes.previousElementSibling;
		if (!block?.matches(".expressive-code") || block.querySelector(markerSelector)) continue;
		const lines = block.querySelectorAll(lineSelector);
		const total = block.querySelector(".ec-tail") ? Number(block.dataset.codeLineCount) : lines.length;
		const rows = [...notes.querySelectorAll(":scope > .code-note-row")];
		const id = String(groups.size);
		const items = rows.map((row) => ({
			row, start: Number(row.dataset.noteStart), end: Number(row.dataset.noteEnd),
			ref: row.querySelector(".code-note-ref"), text: row.querySelector(".code-note-text"),
		}));
		if (!items.length || items.some(({ start, end, ref, text }) =>
			!ref || !text || !Number.isInteger(start) || !Number.isInteger(end) ||
			start < 1 || start > end || end > total)) continue;
		groups.set(id, items);
		const preview = Number(block.style.getPropertyValue("--code-collapse-preview-lines"));
		items.forEach((item, i) => {
			const { row, start, ref } = item;
			const jump = make("button", "code-note-ref");
			jump.type = "button";
			jump.append(...ref.childNodes);
			const label = jump.lastChild.textContent;
			jump.setAttribute("aria-label", "定位到" + label);
			ref.replaceWith(jump);
			// Empty by design. Neither native selection nor code tools copy the badge.
			const marker = make("button", "code-note-marker");
			marker.type = "button";
			marker.setAttribute("aria-label", "查看旁注 " + (i + 1) + "，" + label);
			marker.setAttribute("aria-haspopup", "dialog");
			marker.setAttribute("aria-expanded", "false");
			marker.dataset.noteGroup = id;
			marker.dataset.number = String(i + 1);
			if (preview && start > preview) {
				marker.classList.add("outside-preview");
			}
			if (lines[start - 1]) lines[start - 1].append(marker);
			else {
				marker.hidden = true;
				block.querySelector(".frame").append(marker);
			}
			markers.set(row, marker);
			Object.assign(item, { marker, jump, ref, label });
			row.classList.add("is-linked");
		});
		if (total > lines.length) block.addEventListener("code:materialized", () => {
			const expanded = block.querySelectorAll(lineSelector);
			for (const { start, marker } of items) {
				if (!marker.hidden || !expanded[start - 1]) continue;
				expanded[start - 1].append(marker);
				marker.hidden = false;
			}
		}, { once: true, signal });
	}
	if (!groups.size) return;

	let current, panel, pending;
	const compact = win.matchMedia("(max-width: 680px)");
	function clear(restore = false) {
		if (!current) return;
		const { marker, item, lines, listeners } = current;
		current = null;
		listeners.abort();
		win.cancelAnimationFrame(pending);
		pending = 0;
		panel?.remove();
		panel = null;
		marker.setAttribute("aria-expanded", "false");
		item.row.classList.remove("is-active");
		for (const line of lines) line.classList.remove("code-note-active");
		if (restore && marker.isConnected) marker.focus({ preventScroll: true });
	}

	function position() {
		pending = 0;
		if (!current || !panel) return;
		const rect = current.marker.getBoundingClientRect();
		const { clientWidth: width, clientHeight: height } = doc.documentElement;
		if (rect.bottom < 0 || rect.top > height) return clear();
		if (compact.matches) {
			panel.style.removeProperty("left");
			panel.style.removeProperty("top");
			return;
		}
		const gap = 12;
		const w = panel.offsetWidth;
		const h = panel.offsetHeight;
		const beside = rect.right + w + gap * 2 <= width;
		const left = beside ? rect.right + gap : Math.min(rect.right - w, width - w - gap);
		const top = beside ? rect.top - gap :
			rect.bottom + gap + h <= height - gap ? rect.bottom + gap : rect.top - h - gap;
		panel.style.left = Math.max(gap, left) + "px";
		panel.style.top = Math.max(gap, Math.min(top, height - h - gap)) + "px";
	}
	function schedule() {
		if (panel && !pending) pending = win.requestAnimationFrame(position);
	}

	function control(title, path, action) {
		const button = make("button", "code-note-control");
		button.type = "button";
		button.title = title;
		button.setAttribute("aria-label", title);
		const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
		const line = doc.createElementNS(svg.namespaceURI, "path");
		svg.setAttribute("viewBox", "0 0 24 24");
		svg.setAttribute("aria-hidden", "true");
		line.setAttribute("d", path);
		svg.append(line);
		button.append(svg);
		button.addEventListener("click", (event) => {
			event.stopPropagation();
			action();
		});
		return button;
	}

	function show(marker, popup, navigate = 0) {
		const group = groups.get(marker.dataset.noteGroup);
		const index = Number(marker.dataset.number) - 1;
		const item = group?.[index];
		const frame = marker.closest(".frame");
		if (!frame || !item) return;
		clear();
		const block = frame.closest(".expressive-code");
		if (frame.querySelector(".ec-tail") && item.end > frame.querySelectorAll(lineSelector).length)
			frame.querySelector(".collapse-toggle-btn")?.click();
		const lines = [...frame.querySelectorAll(lineSelector)].slice(item.start - 1, item.end);
		if (!lines.length) return;
		if (block.classList.contains("collapsed") &&
			lines.at(-1).getBoundingClientRect().bottom > frame.getBoundingClientRect().bottom - 40) {
			frame.querySelector(".collapse-toggle-btn")?.click();
		}
		for (const line of lines) {
			const folded = line.closest("details:not([open])");
			if (folded && frame.contains(folded)) folded.open = true;
			line.classList.add("code-note-active");
		}
		item.row.classList.add("is-active");
		const listeners = new AbortController();
		current = { marker, item, lines, listeners };
		const options = { signal: listeners.signal };
		const viewer = frame.closest(".code-viewer");
		viewer?.addEventListener("close", () => clear(), options);
		const rect = marker.getBoundingClientRect();
		if (rect.top < 90 || rect.bottom > win.innerHeight * (popup && compact.matches ? 0.53 : 0.94)) {
			marker.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
		}
		marker.focus({ preventScroll: true });
		if (!popup) return;

		panel = make("div", "code-note-pop");
		if (navigate) panel.classList.add("is-switching");
		panel.setAttribute("role", "dialog");
		panel.setAttribute("aria-label", "旁注 " + (index + 1) + "，" + item.label);
		const head = make("div", "code-note-head");
		const number = make("span", "code-note-number");
		number.textContent = marker.dataset.number;
		const label = make("span", "code-note-label");
		label.textContent = item.label;
		head.append(number, label);
		if (group.length > 1) {
			for (const direction of [-1, 1]) {
				const target = index + direction;
				const button = control(direction < 0 ? "上一条旁注" : "下一条旁注",
					direction < 0 ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6", () => {
						const next = frame.querySelector(markerSelector + '[data-number="' + (target + 1) + '"]');
						if (next) show(next, true, direction);
					});
				button.disabled = !group[target];
				button.dataset.direction = String(direction);
				head.append(button);
			}
		}
		const close = control("关闭旁注", "M6 6l12 12M18 6 6 18", () => clear(true));
		head.append(close);
		const text = item.text.cloneNode(true);
		text.id = "code-note-description";
		panel.setAttribute("aria-describedby", text.id);
		for (const child of text.querySelectorAll("[id]")) child.removeAttribute("id");
		for (const child of text.querySelectorAll("button,.math-tools,.anchor")) child.remove();
		panel.append(head, text);
		(viewer || doc.body).append(panel);
		if (panel.showPopover) {
			panel.popover = "manual";
			panel.showPopover();
		}
		marker.setAttribute("aria-expanded", "true");
		position();
		if (!panel) return;
		const follow = head.querySelector('[data-direction="' + navigate + '"]:enabled');
		(follow || close).focus({ preventScroll: true });
		win.addEventListener("resize", schedule, options);
		doc.addEventListener("scroll", schedule, { ...options, capture: true, passive: true });
	}

	// The full-screen viewer clones the frame. Resolve the live marker there,
	// while reading the description from its original article.
	doc.addEventListener("click", (event) => {
		const target = event.target;
		if (panel?.contains(target)) return;
		const marker = target.closest(markerSelector);
		if (marker && (body.contains(marker) || marker.closest(".code-viewer"))) {
			if (current?.marker === marker && panel) clear(true);
			else show(marker, true);
			return;
		}
		const row = target.closest(".code-note-row.is-linked");
		if (row && body.contains(row) && !target.closest("a,button:not(.code-note-ref),input,summary")) {
			if (!doc.getSelection()?.isCollapsed) return;
			const match = markers.get(row);
			if (match) show(match, false);
			return;
		}
		clear();
	}, { signal });
	doc.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || !current) return;
		event.preventDefault();
		event.stopPropagation();
		clear(true);
	}, { signal, capture: true });
	doc.addEventListener("codeBlockToggle", () => clear(), { signal });
	doc.addEventListener("swup:visit:start", () => clear(), { signal });
	signal.addEventListener("abort", () => {
		clear();
		for (const group of groups.values()) {
			for (const { row, marker, jump, ref } of group) {
				marker.remove();
				ref.append(...jump.childNodes);
				jump.replaceWith(ref);
				row.classList.remove("is-linked");
			}
		}
	}, { once: true });
}
