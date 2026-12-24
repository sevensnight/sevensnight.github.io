// Day math uses UTC calendar fields, independent of the browser's time zone.
// The clock only enters through the editor's local today() helper.
function dateAt(year, month, day) {
	const date = new Date(0);
	date.setUTCFullYear(year, month, day);
	return date;
}

function iso(date) {
	const year = date.getUTCFullYear();
	return year > 0 && year <= 9999 ? date.toISOString().slice(0, 10) : "";
}

export function parseDate(text) {
	const parts = /^(\d{4})(?:([./-])(\d{1,2})\2(\d{1,2})|(\d{2})(\d{2}))$/.exec(text.trim());
	if (!parts) return "";
	const month = Number(parts[3] || parts[5]);
	const day = Number(parts[4] || parts[6]);
	const date = dateAt(Number(parts[1]), month - 1, day);
	return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? iso(date) : "";
}

function shiftMonth(date, amount) {
	const year = date.getUTCFullYear();
	const month = date.getUTCMonth() + amount;
	const last = dateAt(year, month + 1, 0).getUTCDate();
	return dateAt(year, month, Math.min(date.getUTCDate(), last));
}

function focusDay(panel) {
	const cell = panel.querySelector('[data-cell][tabindex="0"]');
	cell?.focus({ preventScroll: true });
	if (panel.scrollHeight > panel.clientHeight) cell?.scrollIntoView({ block: "nearest" });
}

function calendar(panel, input, { icon, today }, position, choose) {
	const now = today();
	let cursor = new Date(input.dataset.iso || now);
	let level = 0;
	const selected = input.dataset.iso;
	const name = input.labels[0].textContent;
	panel.className = "picker-panel calendar-panel";
	panel.setAttribute("role", "dialog");
	panel.setAttribute("aria-label", "选择" + name);
	panel.innerHTML = `<header>
		<button type="button" data-move="-1">${icon("chevron-left")}</button>
		<button type="button" class="period" aria-live="polite"></button>
		<button type="button" data-move="1">${icon("chevron-right")}</button>
	</header>
	<div class="calendar-week" aria-hidden="true">${[..."日一二三四五六"].map(day => `<span>${day}</span>`).join("")}</div>
	<div class="calendar-cells"></div>
	<footer><button type="button" data-clear>清空</button><button type="button" data-now>今天</button></footer>`;
	const heading = panel.querySelector(".period");
	const cells = panel.querySelector(".calendar-cells");

	function render(focus) {
		const year = cursor.getUTCFullYear();
		const month = cursor.getUTCMonth();
		const yearStart = Math.floor((year - 1) / 12) * 12 + 1;
		const title = [`${year} 年 ${month + 1} 月`, `${year} 年`, `${yearStart} – ${Math.min(9999, yearStart + 11)}`][level];
		heading.innerHTML = title + (level < 2 ? icon("keyboard-arrow-down") : "");
		heading.title = ["选择月份", "选择年份", "返回日期"][level];
		for (const button of panel.querySelectorAll("[data-move]")) {
			const prev = button.dataset.move === "-1";
			button.setAttribute("aria-label", (prev ? "上" : "下") + ["个月", "一年", "一组年份"][level]);
			button.disabled = !iso(shiftMonth(cursor, (prev ? -1 : 1) * [1, 12, 144][level]));
		}
		panel.querySelector(".calendar-week").hidden = level !== 0;
		panel.querySelector("[data-clear]").disabled = !input.value;
		cells.classList.toggle("periods", level !== 0);
		const offset = dateAt(year, month, 1).getUTCDay();
		const focusKey = iso(cursor);
		const content = [];
		for (let i = 0; i < (level ? 12 : 42); i++) {
			const date = level === 0 ? dateAt(year, month, i + 1 - offset)
				: shiftMonth(cursor, level === 1 ? i - month : (yearStart + i - year) * 12);
			const key = iso(date);
			if (!key) { content.push("<span></span>"); continue; }
			const label = [date.getUTCDate(), `${i + 1} 月`, yearStart + i][level];
			const full = [`${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`,
				`${year}年${i + 1}月`, `${yearStart + i}年`][level];
			const pressed = !!selected && key.slice(0, 10 - level * 3) === selected.slice(0, 10 - level * 3);
			content.push(`<button type="button" data-cell="${key}" aria-label="${full}" aria-pressed="${pressed}"
				tabindex="${key === focusKey ? 0 : -1}"${!level && key === now ? ' aria-current="date"' : ""}
				class="${!level && date.getUTCMonth() !== month ? "adjacent" : ""}">${label}</button>`);
		}
		cells.innerHTML = content.join("");
		position();
		if (focus) focusDay(panel);
	}

	function move(date) {
		const key = iso(date);
		if (!key) return;
		cursor = date;
		// Within a month only the keyboard cursor needs to move.
		if (!level && !cells.classList.contains("periods")) {
			const next = cells.querySelector(`[data-cell="${key}"]:not(.adjacent)`);
			if (next) {
				cells.querySelector('[tabindex="0"]').tabIndex = -1;
				next.tabIndex = 0;
				return focusDay(panel);
			}
		}
		render(true);
	}
	heading.onclick = () => { level = (level + 1) % 3; render(true); };
	for (const button of panel.querySelectorAll("[data-move]")) {
		button.onclick = () => {
			cursor = shiftMonth(cursor, Number(button.dataset.move) * [1, 12, 144][level]);
			render(false);
		};
	}
	cells.onclick = event => {
		const cell = event.target.closest("[data-cell]");
		if (!cell) return;
		if (!level) return choose(cell.dataset.cell);
		level--;
		move(new Date(cell.dataset.cell));
	};
	panel.querySelector("[data-clear]").onclick = () => choose("");
	panel.querySelector("[data-now]").onclick = () => choose(now);
	cells.onkeydown = event => {
		const width = level ? 3 : 7;
		const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -width, ArrowDown: width }[event.key];
		const year = cursor.getUTCFullYear(), month = cursor.getUTCMonth(), day = cursor.getUTCDate();
		if (delta) {
			move(level ? shiftMonth(cursor, delta * (level === 2 ? 12 : 1)) : dateAt(year, month, day + delta));
		} else if (event.key === "PageUp" || event.key === "PageDown") {
			move(shiftMonth(cursor, (event.key === "PageUp" ? -1 : 1) * [event.shiftKey ? 12 : 1, 12, 144][level]));
		} else if (!level && (event.key === "Home" || event.key === "End")) {
			move(dateAt(year, month, day - cursor.getUTCDay() + (event.key === "End" ? 6 : 0)));
		} else return;
		event.preventDefault();
	};
	render(false);
}

// One transient panel per editor. Keep it next to the field in tab order;
// the popover top layer escapes the settings pane's scrolling clip.
export function bindPickers(form, signal, helpers) {
	const panel = document.createElement("div");
	panel.id = "field-popup";
	panel.popover = "manual";
	let active;
	let highlighted = -1;
	let picking = false;

	function close(restore = false) {
		if (!active) return;
		const { input, button, date } = active;
		active = null;
		panel.hidePopover?.();
		panel.remove();
		panel.replaceChildren();
		button.setAttribute("aria-expanded", "false");
		button.removeAttribute("aria-controls");
		if (input.matches("[role=combobox]")) {
			input.setAttribute("aria-expanded", "false");
			input.removeAttribute("aria-controls");
			input.removeAttribute("aria-activedescendant");
		}
		if (restore) (date && matchMedia("(pointer: coarse)").matches ? button : input).focus({ preventScroll: true });
	}

	function choose(value) {
		const { input } = active;
		close(true);
		if (input.value === value) return;
		input.value = value;
		picking = true;
		input.dispatchEvent(new Event("input", { bubbles: true }));
		picking = false;
		input.dispatchEvent(new Event("change", { bubbles: true }));
	}

	function position() {
		if (!active) return;
		const { wrap, date } = active;
		const box = wrap.getBoundingClientRect();
		if (!box.width) return close();
		const viewport = window.visualViewport;
		const width = viewport?.width || document.documentElement.clientWidth;
		const height = viewport?.height || window.innerHeight;
		const left = viewport?.offsetLeft || 0;
		const top = viewport?.offsetTop || 0;
		const pane = wrap.closest(".options-body")?.getBoundingClientRect();
		if (box.bottom <= Math.max(top, pane?.top ?? top) || box.top >= top + height) return close();
		const row = date && wrap.closest(".pair")?.getBoundingClientRect();
		const anchor = row && row.width <= 380 ? row : box;
		const desired = date ? Math.min(380, Math.max(row ? 270 : 294, anchor.width)) : Math.max(186, box.width);
		const size = Math.min(width - 24, desired);
		const below = top + height - box.bottom - 19;
		const above = box.top - top - 19;
		const room = Math.max(below, above);
		panel.classList.toggle("compact", date && room < 374);
		panel.classList.toggle("short", date && room < 295);
		panel.style.width = size + "px";
		panel.style.maxHeight = Math.floor(Math.min(height - 24, room, date ? 408 : 248)) + "px";
		const h = panel.offsetHeight;
		const y = h > below && above > below ? box.top - 7 - h : box.bottom + 7;
		panel.style.left = Math.max(left + 12, Math.min(anchor.left, left + width - size - 12)) + "px";
		panel.style.top = Math.max(top + 12, Math.min(y, top + height - h - 12)) + "px";
	}

	function highlight(index) {
		const options = panel.children;
		options[highlighted]?.classList.remove("highlight");
		highlighted = index;
		const option = options[index];
		if (option) {
			option.classList.add("highlight");
			active.input.setAttribute("aria-activedescendant", option.id);
			option.scrollIntoView({ block: "nearest" });
		} else active.input.removeAttribute("aria-activedescendant");
	}

	function suggest(input, filter) {
		const values = Array.from(document.getElementById(input.dataset.options).options, option => option.value);
		const term = filter ? input.value.trim().toLowerCase() : "";
		panel.className = "picker-panel suggestions";
		panel.setAttribute("role", "listbox");
		panel.setAttribute("aria-label", input.labels[0].textContent);
		panel.replaceChildren();
		for (const value of values) {
			if (!value.toLowerCase().includes(term)) continue;
			const option = document.createElement("div");
			option.id = "pick-option-" + panel.childElementCount;
			option.setAttribute("role", "option");
			option.setAttribute("aria-selected", String(input.value === value));
			option.textContent = value;
			if (input.value === value) option.insertAdjacentHTML("beforeend", helpers.icon("check"));
			option.onmousedown = event => event.preventDefault();
			option.onclick = () => choose(value);
			panel.append(option);
		}
		if (!panel.childElementCount) {
			if (filter) return close();
			const hint = document.createElement("small");
			hint.textContent = "暂无选项，可直接输入";
			panel.append(hint);
		}
		position();
		if (active) highlight(Array.from(panel.children).findIndex(el => el.getAttribute("aria-selected") === "true"));
	}

	for (const wrap of form.querySelectorAll(".pick-input")) {
		const input = wrap.querySelector("input");
		const button = wrap.querySelector("button");
		const date = input.hasAttribute("data-date");
		const field = { wrap, input, button, date };
		function open(filter = false) {
			if (active !== field) {
				close();
				active = field;
				wrap.append(panel);
				panel.showPopover?.();
				button.setAttribute("aria-expanded", "true");
				button.setAttribute("aria-controls", panel.id);
			}
			if (date) calendar(panel, input, helpers, position, choose);
			else {
				input.focus({ preventScroll: true });
				input.setAttribute("aria-expanded", "true");
				input.setAttribute("aria-controls", panel.id);
				suggest(input, filter);
			}
		}

		if (date) {
			function validate() {
				input.dataset.iso = parseDate(input.value);
				const invalid = input.value && !input.dataset.iso;
				input.setCustomValidity(invalid ? "请填写有效日期，例如 2025-09-26" : "");
				const { published, updated } = form.elements;
				if (updated?.dataset.iso) {
					const early = updated.dataset.iso < published.dataset.iso;
					updated.setCustomValidity(early ? "更新日期不能早于发布日期" : "");
				}
			}
			validate();
			input.addEventListener("blur", () => {
				if (input.dataset.iso) input.value = input.dataset.iso;
			});
			input.addEventListener("input", () => { validate(); if (active === field) close(); });
		} else {
			input.addEventListener("input", event => {
				if (!picking && !event.isComposing) open(true);
			});
		}
		input.onclick = () => {
			if (active !== field && !(date && matchMedia("(pointer: coarse)").matches)) open();
		};
		button.onclick = () => {
			if (active === field) return close(true);
			open();
			if (date) focusDay(panel);
		};
		input.addEventListener("keydown", event => {
			if (event.isComposing) return;
			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				event.preventDefault();
				if (active !== field) open();
				if (date) return focusDay(panel);
				const count = panel.querySelectorAll('[role="option"]').length;
				if (!count) return;
				const step = event.key === "ArrowDown" ? 1 : -1;
				highlight(highlighted < 0 ? (step > 0 ? 0 : count - 1) : (highlighted + step + count) % count);
			} else if (event.key === "Enter" && active === field) {
				event.preventDefault();
				if (!date && highlighted >= 0) choose(panel.children[highlighted].textContent);
				else close();
			}
		});
	}
	function outside(event) {
		if (active && !active.wrap.contains(event.target) && !panel.contains(event.target)) close();
	}
	document.addEventListener("pointerdown", outside, { capture: true, signal });
	document.addEventListener("focusin", outside, { signal });
	// Scrolling into view (keyboard focus, mobile keyboard) must not immediately
	// dismiss a newly opened picker. Track its anchor until it leaves the pane.
	document.addEventListener("scroll", event => {
		if (active && event.target.contains(active.wrap)) position();
	}, { capture: true, passive: true, signal });
	window.visualViewport?.addEventListener("scroll", position, { signal });
	window.addEventListener("resize", position, { signal });
	window.visualViewport?.addEventListener("resize", position, { signal });
	document.addEventListener("keydown", event => {
		if (!active || event.isComposing) return;
		if (event.key === "Escape") {
			event.preventDefault();
			close(true);
		} else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") close();
	}, { signal });
	signal.addEventListener("abort", () => close(), { once: true });
}
