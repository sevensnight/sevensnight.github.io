import { showArticleDialog } from "../article-dialog";
import { parsePosition } from "../reading-position";
import type { ReadingEntry } from "./catalog";
import { snapshot, applyData, counts, exportData } from "./profile";
import { groups, compareData, type Difference, type Group, type Resolution } from "./transfer";
import css from "../../styles/reader-data.css?inline";

const escape = (value: string) => value.replace(/[&<>"']/g, c =>
	({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const states = { new: "新增", duplicate: "重复", conflict: "冲突", invalid: "已跳过" };
type Filter = keyof typeof states;
const stateOf = (item: Difference): Filter => item.status === "unavailable" ? "invalid" : item.status;
const category = Object.keys(groups) as Group[];
const priority = { conflict: 0, new: 1, invalid: 2, duplicate: 3 };

function displayValue(change: Difference, value?: string) {
	if (!value) return "无";
	if (change.setting?.key === "blog:reading-settings") {
		const data = JSON.parse(value);
		return `字号 ${data.size}% · 行距 ${data.leading} · 代码 ${data.code}% · 宽度 ${data.width}px · ${data.paper ? "暖色" : "普通"} · ${data.numbers ? "有" : "无"}公式编号`;
	}
	if (change.setting) {
		const modes: Record<string, string> = { light: "浅色", dark: "深色", true: "开", false: "关", auto: "自动",
			off: "关闭", on: "开启", none: "无", overlay: "叠加", banner: "横幅", fullscreen: "全屏" };
		return modes[value] || value;
	}
	return escape(value);
}

export async function showReaderData(entries: ReadingEntry[], parent: AbortSignal, refresh: () => Promise<void>) {
	if (parent.aborted || document.querySelector("dialog.reader-data")) return;
	const library = document.querySelector<HTMLDialogElement>("dialog.study-panel[open]");
	const box = document.createElement("dialog");
	box.className = "article-dialog study-panel reader-data";
	box.dataset.pagefindIgnore = "";
	box.setAttribute("aria-label", "数据管理");
	const sheet = document.createElement("style");
	sheet.textContent = css;
	box.innerHTML = `<header><h2>数据管理</h2><button type="button" class="study-x" aria-label="关闭数据管理" data-action="close">
		<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button></header>
		<div class="data-body">
			<p class="data-intro">在此浏览器中备份和恢复，不上传文件。只处理公开文章及当前歌单的收藏标识。后台私稿请在本地管理页单独备份。</p>
			<div class="data-groups"></div>
			<input id="reader-backup-file" type="file" accept=".json,application/json" hidden>
			<div class="data-preview"></div>
		</div>
		<p class="data-status" role="status"></p>
		<footer><button type="button" data-action="choose">导入 JSON</button>
			<button type="button" data-action="cancel" hidden>返回</button>
			<button type="button" class="data-primary" data-action="export">导出备份</button>
			<button type="button" class="data-primary" data-action="apply" hidden>合并导入</button></footer>`;
	box.append(sheet);
	document.body.append(box);
	showArticleDialog(box);
	library?.classList.add("study-covered");
	const close = () => box.close();
	parent.addEventListener("abort", close, { once: true });
	box.addEventListener("close", () => {
		parent.removeEventListener("abort", close);
		library?.classList.remove("study-covered");
		box.remove();
		if (library?.open) library.querySelector<HTMLButtonElement>('[data-sdo="data"]')?.focus({ preventScroll: true });
	}, { once: true });
	const q = <T extends HTMLElement = HTMLElement>(selector: string) => box.querySelector<T>(selector)!;
	const preview = q(".data-preview"), status = q(".data-status"), picker = q<HTMLInputElement>("#reader-backup-file");
	const files = q(".data-groups");
	const button = (action: string) => q<HTMLButtonElement>('[data-action="' + action + '"]');
	const choices = new Map<Difference, Resolution>();
	const included = new Set(category);
	let baseline: Awaited<ReturnType<typeof snapshot>>;
	let backup: unknown;
	let diff: Difference[] | undefined;
	let filter: Filter | undefined;
	let limit = 25, busy = false;
	const active = () => (diff ?? []).filter(item => included.has(item.group));
	const actionable = () => active().filter(item =>
		item.status === "new" || (item.status === "conflict" && (choices.get(item) ?? "keep") !== "keep"));

	function updateButton() {
		button("apply").disabled = busy || !actionable().length;
		button("apply").textContent = "合并导入 · " + actionable().length;
		button("export").disabled = busy || !baseline || !category.some(group => included.has(group) && counts(baseline)[group]);
		button("choose").disabled = busy;
		button("cancel").disabled = busy;
		files.inert = preview.inert = busy;
	}
	function draw() {
		const importing = !!diff;
		box.toggleAttribute("data-importing", importing);
		const local = counts(baseline);
		button("choose").hidden = button("export").hidden = importing;
		button("cancel").hidden = button("apply").hidden = !importing;
		files.classList.toggle("compact", importing);
		files.innerHTML = category.map(key =>
			`<label><input type="checkbox" data-group="${key}" ${included.has(key) ? "checked" : ""}><span>${groups[key]}</span><b>${local[key]}</b></label>`).join("");
		updateButton();
		if (!diff) {
			preview.innerHTML = '<small class="data-help">勾选要导出的内容。旧版阅读记录 JSON 也可以导入。备份中包含划线和笔记原文，请妥善保存。</small>';
			return;
		}
		const changes = active();
		const visible = changes.filter(item => !filter || stateOf(item) === filter);
		const stats = (Object.keys(states) as Filter[]).map(key =>
			`<button type="button" data-state="${key}" aria-pressed="${filter === key}"><b>${changes.filter(x => stateOf(x) === key).length}</b>${states[key]}</button>`).join("");
		const dead = changes.filter(item => item.status === "unavailable").length;
		const rows = visible.slice(0, limit).map(item => {
			const state = stateOf(item);
			const kind = item.status === "unavailable" ? "文章链接已失效" : states[state];
			const conflict = state === "conflict";
			const value = choices.get(item) ?? "keep";
			const select = conflict ? `<label class="study-select"><select data-decision="${diff!.indexOf(item)}" aria-label="${escape(item.label.slice(0, 100))} 的冲突处理">
				<option value="keep" ${value === "keep" ? "selected" : ""}>保留本机</option>
				<option value="import" ${value === "import" ? "selected" : ""}>采用备份</option>
				${item.combined ? `<option value="combine" ${value === "combine" ? "selected" : ""}>合并笔记</option>` : ""}
			</select></label>` : "";
			const comparison = conflict || (state === "new" && item.after);
			return `<div class="data-row"><div><small>${groups[item.group]} · ${kind}</small><strong>${escape(item.label)}</strong></div>${select}
				${comparison ? `<div class="data-diff"><p><small>本机</small>${displayValue(item, item.before)}</p><p><small>备份</small>${displayValue(item, item.after)}</p></div>` : ""}</div>`;
		}).join("");
		preview.innerHTML = `<div class="data-stats">${stats}</div>
			<small class="data-help">冲突默认保留本机版本。重复记录会跳过。${dead ? dead + " 个文章链接已失效。" : ""}点上方数字筛选差异。</small>
			${rows || '<p class="data-empty">当前范围内没有记录。</p>'}
			${visible.length > limit ? '<button type="button" data-action="more">继续查看</button>' : ""}`;
	}
	function compare(input: unknown) {
		const changes = compareData(input, baseline, entries, location.origin, parsePosition);
		diff = changes.sort((a, b) => priority[stateOf(a)] - priority[stateOf(b)]);
		choices.clear();
		filter = undefined;
		limit = 25;
		backup = input;
		draw();
		q(".data-body").scrollTop = 0;
	}
	async function run(task: () => Promise<void>) {
		if (busy) return;
		busy = true;
		status.textContent = "";
		updateButton();
		try { await task(); }
		catch (error) {
			status.textContent = error instanceof Error && !(error instanceof DOMException) ? error.message :
				"本机存储不可用或空间不足，请检查后重试。";
		} finally {
			busy = false;
			updateButton();
		}
	}
	picker.onchange = () => void run(async () => {
		const file = picker.files?.[0];
		picker.value = "";
		if (!file) return;
		if (file.size > 32 * 1024 * 1024) throw new Error("文件超过 32 MB，请分组导入。");
		let input;
		try { input = JSON.parse(await file.text()); }
		catch { throw new Error("无法读取文件，请使用有效的 JSON 备份。"); }
		baseline = await snapshot(entries);
		compare(input);
		status.textContent = "请确认差异。合并前不会改动本机记录。";
	});
	box.onchange = event => {
		const target = event.target;
		if (target instanceof HTMLInputElement && target.dataset.group) {
			const group = target.dataset.group as Group;
			if (target.checked) included.add(group); else included.delete(group);
			draw();
			q('[data-group="' + group + '"]').focus({ preventScroll: true });
		}
		if (target instanceof HTMLSelectElement && target.dataset.decision && diff) {
			choices.set(diff[Number(target.dataset.decision)], target.value as Resolution);
			updateButton();
		}
	};
	box.onclick = event => {
		if (event.target === box) return close();
		const target = (event.target as Element)?.closest("button");
		if (!target) return;
		const { action, state } = target.dataset;
		if (action === "close") return close();
		if (busy) return;
		if (state) {
			filter = state === filter ? undefined : state as Filter;
			limit = 25;
			draw();
		} else if (action === "choose") picker.click();
		else if (action === "more") { limit += 25; draw(); }
		else if (action === "export") void run(async () => {
			exportData(await snapshot(entries), included);
			status.textContent = "备份已生成。文件仅包含所选数据。";
		});
		else if (action === "cancel") {
			diff = undefined;
			choices.clear();
			backup = undefined;
			status.textContent = "";
			draw();
		} else if (action === "apply") void run(async () => {
			const now = await snapshot(entries);
			if (JSON.stringify(now) !== JSON.stringify(baseline)) {
				baseline = now;
				compare(backup);
				status.textContent = "本机数据已变化，请重新核对差异。";
				return;
			}
			if (!box.open || parent.aborted) return;
			const chosen = actionable();
			await applyData(baseline, chosen, choices);
			diff = undefined;
			choices.clear();
			backup = undefined;
			baseline = await snapshot(entries);
			draw();
			status.textContent = "已合并 " + chosen.length + " 项，未选择的内容保持原样。";
			await refresh();
		});
	};
	await run(async () => {
		baseline = await snapshot(entries);
		draw();
	});
}
