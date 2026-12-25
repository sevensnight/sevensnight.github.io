import { btn, dialog, escapeHTML, handle, icon, iconButton, sizeOf, when } from "./studio.js";

const filters = [
	["all", "全部", () => true],
	["images", "图片", row => row.image],
	["files", "附件", row => !row.image],
	["missing", "缺失", row => row.missing],
	["unused", "未引用", row => row.unused],
	["same", "重复", row => row.same],
	["large", "过大", row => row.large],
];
const nameOf = path => path.split("/").at(-1);
const mark = (label, warn = false) => `<span class="studio-tag${warn ? " warn" : ""}">${label}</span>`;
function usage(refs) {
	return refs.length
		? refs
				.map(
					ref =>
						`<div class="reference-line"><b>${escapeHTML(ref.title)}${ref.draft ? " · 草稿" : ""}</b>
			<small>${escapeHTML(ref.path)}${ref.line ? " · 第 " + ref.line + " 行" : ""} · ${ref.type}</small></div>`,
				)
				.join("")
		: '<p class="explain">没有找到静态引用。动态路径和私稿中的使用情况需要单独核对。</p>';
}
const actions = {
	rename: ["改名", "edit-outline"],
	optimize: ["转 WebP", "image-outline"],
	remove: ["移入回收站", "delete-outline"],
	restore: ["从 Git 恢复", "settings-backup-restore"],
};
const info = row => ({ path: row.path, stamp: row.stamp });

export async function showResources({ main, header, api, run, toast, signal }) {
	main.dataset.kind = "resources";
	main.innerHTML =
		header("资源管理") + '<p class="explain" role="status">正在核对图片、附件与文章引用…</p>';
	let rows = [],
		history = [],
		current = "all",
		query = "",
		page = 0;
	const selected = new Set(),
		images = new Map();
	const $ = selector => main.querySelector(selector);
	const perPage = 24;
	const observer = new IntersectionObserver(
		entries => {
			for (const entry of entries) {
				if (!entry.isIntersecting) continue;
				const target = entry.target;
				observer.unobserve(target);
				const row = rows[target.dataset.thumb];
				if (!row || !target.isConnected) continue;
				let cached = images.get(row.stamp);
				if (!cached) {
					cached = api("resourceThumb", { ...info(row), size: "list" })
						.then(result => result.src)
						.catch(() => null);
					images.set(row.stamp, cached);
				}
				void cached.then(src => {
					if (!src || signal.aborted || !target.isConnected) return;
					const img = new Image();
					img.alt = "";
					img.decoding = "async";
					img.src = src;
					target.replaceChildren(img);
				});
			}
		},
		{ rootMargin: "120px" },
	);
	signal.addEventListener("abort", () => observer.disconnect(), { once: true });

	function details(row) {
		const box = dialog(
			nameOf(row.path),
			`<p class="media-path">${escapeHTML(row.path)}</p>
			${row.image && !row.missing ? '<img class="media-detail" alt="图片预览" hidden>' : ""}
			<p class="explain">${row.missing ? "本地缺失" : sizeOf(row.size)}${row.locked ? " · 站点资源或受保护文件，仅供查看" : ""}</p>
			<h3>使用位置 · ${row.refs.length}</h3>${usage(row.refs)}
			${row.same ? "<h3>相同内容</h3>" + row.same.map(name => `<p class="media-path">${escapeHTML(name)}</p>`).join("") : ""}`,
			(row.missing && !row.locked ? btn("one-restore", "从 Git 恢复", "history", "primary") : "") +
				btn("copy-file", "复制路径", "link", "secondary"),
		);
		const img = box.querySelector("img");
		if (img)
			void api("resourceThumb", info(row))
				.then(result => {
					img.src = result.src;
					img.hidden = false;
				})
				.catch(error => toast(error.message, true));
		handle(box, "#copy-file", async () => {
			await navigator.clipboard.writeText(row.path.replace(/^public\//, "/"));
			toast("已复制路径");
		});
		if (box.querySelector("#one-restore"))
			handle(box, "#one-restore", async () => {
				await preview("restore", [row]);
				box.close();
			});
	}
	function backups() {
		const box = dialog(
			"回收站与操作记录",
			`<p class="explain">备份保存在本机项目目录外。恢复时会核对文件版本，若有后续修改将停止。</p>
			<div class="studio-list">${
				history
					.map(
						(entry, i) => `<div class="studio-row">
				<div class="media-name"><b>${escapeHTML(entry.label)} · ${when(entry.time)}</b>
				<small>${entry.paths.map(p => escapeHTML(nameOf(p))).join("、")}</small></div>
				<button type="button" data-undo="${i}" class="secondary">恢复</button></div>`,
					)
					.join("") || '<p class="explain">暂无操作记录。</p>'
			}</div>`,
		);
		history.forEach((entry, i) => {
			handle(box, `[data-undo="${i}"]`, async () => {
				if (!confirm("确认还原这次操作涉及的资源和文章引用？")) return;
				await api("resourceUndo", { id: entry.id, confirm: true });
				box.close();
				await reload();
				toast("已还原文件和引用");
			});
		});
	}
	async function preview(operation, chosen, prefix) {
		const plan = await api("resourcePlan", { operation, selection: chosen.map(info), prefix });
		const count = plan.rows.filter(row => !row.skip).length;
		const broken = operation === "remove" && plan.rows.some(row => row.refs.length);
		const total = plan.rows.reduce((sum, row) => sum + row.size - row.after, 0);
		const summary = broken
			? "移走后，下列文章的引用将失效。请先确认这些位置。"
			: operation === "optimize"
				? "静态图片最长边 2560 像素，质量 88。预计节省 " + sizeOf(total) + "。"
				: operation === "restore"
					? "取回最近一次提交的文件，不覆盖现有内容。"
					: operation === "rename"
						? "只替换下列文件和可精确定位的引用。"
						: "文件会移到项目外，可在操作记录中还原。";
		const box = dialog(
			plan.label + " · " + count,
			`<p class="explain ${broken ? "warn" : ""}">${summary}</p>
			${plan.rows
				.map(
					row => `<div class="media-impact">
				<b>${escapeHTML(row.path)}</b>
				<small>${
					row.skip
						? "已跳过 · 没有变小"
						: row.hash
							? "Git · " + row.hash + " · " + sizeOf(row.after)
							: row.next
								? "→ " + escapeHTML(nameOf(row.next)) + " · " + sizeOf(row.size) + " → " + sizeOf(row.after)
								: "移入回收站"
				}</small>
				${row.skip ? "" : usage(row.refs)}</div>`,
				)
				.join("")}
			${broken ? '<label class="review-check"><input type="checkbox" id="risk">我已核对这些引用，仍要移走</label>' : ""}`,
			'<button type="button" data-cancel>取消</button>' +
				(count ? btn("apply-media", "确认" + plan.label, "check", "primary") : ""),
			true,
		);
		if (!count) return;
		const confirm = box.querySelector("#apply-media");
		if (broken) {
			confirm.disabled = true;
			box.querySelector("#risk").onchange = event => (confirm.disabled = !event.target.checked);
		}
		handle(box, "#apply-media", async () => {
			if (broken && !box.querySelector("#risk").checked) return;
			await api("resourceApply", { token: plan.token, confirm: true });
			box.close();
			await reload();
			toast("已完成，原文件已在项目外备份");
		});
	}
	async function operate(key) {
		const chosen = Array.from(selected);
		if (!chosen.length) return;
		if (key !== "rename") return preview(key, chosen);
		const box = dialog(
			"更改文件名",
			`<label>${chosen.length === 1 ? "新文件名" : "文件名前缀"}<input id="file-prefix" maxlength="90" placeholder="例如 summer"></label>
			<p class="explain">保留文件夹和扩展名。${chosen.length > 1 ? "按勾选顺序添加 -01、-02 等编号。" : ""}</p>`,
			btn("plan-rename", "预览修改", "arrow-forward", "primary"),
		);
		box.querySelector("input").focus();
		handle(box, "#plan-rename", async () => {
			await preview(key, chosen, box.querySelector("input").value);
			box.close();
		});
	}
	function selectionBar() {
		const bar = $("#asset-selection");
		bar.hidden = !selected.size;
		const chosen = Array.from(selected);
		bar.querySelector("b").textContent = "已选 " + chosen.length;
		for (const el of bar.querySelectorAll("[data-op]")) {
			const op = el.dataset.op;
			el.hidden = chosen.some(
				row => row.missing !== (op === "restore") || (op === "optimize" && !row.image),
			);
		}
		bar.querySelector("small").hidden =
			!chosen.some(row => row.missing) || chosen.every(row => row.missing);
	}
	function draw() {
		observer.disconnect();
		const test = filters.find(([key]) => key === current)[2];
		const list = rows.filter(
			row =>
				test(row) &&
				(!query || [row.path, ...row.refs.map(r => r.title)].join(" ").toLowerCase().includes(query)),
		);
		const pages = Math.ceil(list.length / perPage);
		page = Math.min(page, Math.max(0, pages - 1));
		const visible = list.slice(page * perPage, (page + 1) * perPage);
		$("#asset-list").innerHTML =
			visible
				.map(
					(row, i) => `<div class="asset-row">
			<input type="checkbox" aria-label="选择 ${escapeHTML(nameOf(row.path))}" data-pick="${i}" ${row.locked ? "disabled" : ""} ${selected.has(row) ? "checked" : ""}>
			<button type="button" data-details="${i}">
				<span class="asset-thumb" ${!row.missing && row.image ? `data-thumb="${rows.indexOf(row)}"` : ""}>${icon(row.missing ? "link-off" : row.image ? "image-outline" : "file-present-outline")}</span>
				<span class="media-name"><b>${escapeHTML(nameOf(row.path))}</b><small>${escapeHTML(row.path.slice(0, -nameOf(row.path).length))}</small></span>
				<span class="media-flags">${row.missing ? mark("缺失", true) : ""}${row.unused ? mark("未引用") : ""}${row.large ? mark("过大", true) : ""}${row.same ? mark("重复") : ""}${row.locked ? mark("只读") : ""}</span>
				<span class="media-size">${row.missing ? "—" : sizeOf(row.size)}</span>
				<span class="media-count">${row.refs.length} 处引用 ${icon("chevron-right")}</span>
			</button></div>`,
				)
				.join("") || '<div class="empty">没有匹配的资源</div>';
		$("#asset-list").onchange = event => {
			const row = visible[event.target.dataset.pick];
			if (event.target.checked) selected.add(row);
			else selected.delete(row);
			selectionBar();
		};
		$("#asset-list").onclick = event => {
			const button = event.target.closest("[data-details]");
			if (button) details(visible[button.dataset.details]);
		};
		for (const target of main.querySelectorAll("[data-thumb]")) observer.observe(target);
		const pager = $("#asset-pages");
		pager.hidden = pages <= 1;
		pager.querySelector("span").textContent = page + 1 + " / " + pages;
		pager.firstElementChild.disabled = page === 0;
		pager.lastElementChild.disabled = page + 1 >= pages;
		for (const tab of main.querySelectorAll("[data-group]"))
			tab.setAttribute("aria-pressed", String(tab.dataset.group === current));
		selectionBar();
	}
	async function reload() {
		const data = await api("resources");
		if (signal.aborted) return;
		selected.clear();
		rows = data.items;
		history = data.history;
		main.innerHTML =
			header(
				"资源管理",
				rows.length,
				btn("backups", "操作记录", "history", "secondary") +
					iconButton("重新扫描", "sync", 'id="rescan"'),
			) +
			`<div class="asset-tools">
				<label class="search">${icon("search")}<input id="asset-query" type="search" placeholder="搜索路径或文章" aria-label="搜索资源" value="${escapeHTML(query)}"></label>
				<div class="studio-tabs">${filters.map(([key, label, test]) => `<button type="button" data-group="${key}">${label}<span>${rows.filter(test).length}</span></button>`).join("")}</div>
			</div><p class="explain">图片超过 1 MB、附件超过 5 MB 会标为过大。未引用仅代表没有找到静态引用。</p>
			<div id="asset-selection" hidden><b></b><small>请分开选择缺失和已有文件</small>
			${Object.entries(actions)
				.map(
					([key, [label, symbol]]) =>
						`<button type="button" data-op="${key}">${icon(symbol)}${label}</button>`,
				)
				.join("")}
			${iconButton("取消选择", "close", 'id="unselect"')}</div>
			<div id="asset-list"></div><div id="asset-pages">${iconButton("上一页", "chevron-left", "")}<span></span>${iconButton("下一页", "chevron-right", "")}</div>`;
		$("#rescan").onclick = () => run(reload);
		$("#backups").onclick = backups;
		$("#unselect").onclick = () => {
			selected.clear();
			draw();
		};
		$("#asset-query").oninput = event => {
			query = event.target.value.trim().toLowerCase();
			page = 0;
			draw();
		};
		for (const tab of main.querySelectorAll("[data-group]"))
			tab.onclick = () => {
				current = tab.dataset.group;
				page = 0;
				draw();
			};
		for (const button of main.querySelectorAll("[data-op]"))
			button.onclick = () => run(() => operate(button.dataset.op));
		for (const [i, button] of Array.from(main.querySelectorAll("#asset-pages button")).entries())
			button.onclick = () => {
				page += i ? 1 : -1;
				draw();
				$(".asset-tools").scrollIntoView({ block: "start" });
			};
		draw();
	}
	await reload();
}
