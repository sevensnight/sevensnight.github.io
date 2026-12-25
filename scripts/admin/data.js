import { asText, autoBackup, backupDraft, backupExisting, backupSetting, localDrafts, recoverDraft } from "./drafts.js";
import { btn, dialog, diffHTML, escapeHTML as escape, handle, icon, iconButton, lineDiff, sizeOf, when } from "./studio.js";

function unpack(entry) {
	const files = entry.files.map(({ name, type, data }) => {
		const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
		return { name, file: new File([bytes], name, { type }) };
	});
	return { ...entry, files };
}

function download(entry) {
	const pack = { format: "sevensnight.draft", version: 1, entry };
	const url = URL.createObjectURL(new Blob([JSON.stringify(pack)], { type: "application/json" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = "private-draft-" + new Date(entry.time).toISOString().slice(0, 10) + ".json";
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 15000);
}

export async function showBackups({ main, header, api, run, toast, signal, navigate }) {
	const refresh = async () => {
		const [disk, local] = await Promise.all([api("backupList"), localDrafts()]);
		if (signal.aborted) return;
		const drafts = disk.drafts.sort((a, b) => b.versions[0].time - a.versions[0].time);
		const match = key => local.find(item => item.key === key);
		const missing = local.filter(item => !drafts.some(row => row.key === item.key && row.versions[0].time >= item.time));
		main.dataset.kind = "backups";
		main.innerHTML = header("数据管理", null,
			btn("backup-import", "导入私稿", "folder-open-outline", "secondary") +
			btn("backup-now", "立即备份", "save-outline", "primary")) +
			`<input type="file" id="backup-file" accept=".json,application/json" hidden>
			<div class="backup-summary">
				<span class="studio-symbol">${icon("settings-backup-restore")}</span>
				<div><h2>私稿与图片</h2><p>浏览器内有 ${local.length} 份私稿${missing.length ? "，其中 " + missing.length + " 份待备份" : ""}。每份最多保留 ${disk.limit} 个磁盘版本。</p></div>
				<label><input type="checkbox" id="backup-auto" ${autoBackup() ? "checked" : ""}>自动备份</label>
			</div>
			<details class="backup-path"><summary>${icon("folder-outline")}查看本机保存位置</summary>
				<p>${escape(disk.directory)}</p>
				<p>备份以明文保存在项目外，清除浏览器数据后仍可恢复。导出的 JSON 包含正文、填写的文章信息和暂存图片，请妥善保管。</p>
			</details>
			${disk.unreadable ? `<p class="explain warn">有 ${disk.unreadable} 份备份目录异常，原文件已保留。</p>` : ""}
			<div class="backup-title"><h2>磁盘备份 <span>${drafts.length}</span></h2>${btn("open-drafts", "打开私稿箱", "lock-person-outline")}</div>
			<div class="studio-list">${drafts.map(({ key, versions }, index) => {
				const row = versions[0];
				return `<div class="studio-row">
					<button class="studio-main" data-backup="${index}">
						<span class="studio-symbol">${icon("history")}</span>
						<span><b>${escape(row.title || "未命名私稿")}</b><small>${versions.length} 个版本 · ${row.count} 张图片 · ${match(key) ? "私稿箱中" : "仅磁盘"}</small></span>
					</button>
					<time>${when(row.time)}</time>
					${iconButton("查看差异与恢复", "compare-arrows", `data-backup="${index}"`)}
					${iconButton("移除磁盘备份", "delete-outline", `data-purge="${index}"`)}
				</div>`;
			}).join("")}</div>
			${drafts.length ? "" : `<p class="explain">暂无磁盘版本。启用自动备份后，编辑器会在暂存时同步保存私稿和图片。</p>`}
			<div class="backup-help"><h3>阅读数据</h3><p>笔记、划线、进度、音乐收藏和主题保存在各自的博客站点中。请在需要迁移的博客打开「阅读中心 → 数据管理」。</p></div>`;
		const q = selector => main.querySelector(selector);
		q("#backup-now").disabled = !local.length;
		q("#backup-now").onclick = () => run(async () => {
			const n = await backupExisting(api, true);
			await refresh();
			toast("已核对并备份 " + n + " 份私稿");
		});
		q("#open-drafts").onclick = () => run(() => navigate("drafts"));
		q("#backup-auto").onchange = event => run(async () => {
			const enabled = event.target.checked;
			localStorage.setItem(backupSetting(), enabled ? "on" : "off");
			if (enabled) await backupExisting(api);
			await refresh();
			toast(enabled ? "已启用自动备份" : "已关闭自动备份，已有版本仍保留");
		});

		async function compare(record, imported) {
			const original = match(record?.key || imported.key);
			const options = record?.versions.map((v, i) =>
				`<option value="${i}">${i === 0 ? "最近 · " : ""}${when(v.time)} · ${v.length} 字符 · ${v.count} 图</option>`).join("");
			const box = dialog(record ? "私稿版本" : "导入私稿",
				(options ? `<label>选择备份版本<span class="select-shell"><select id="backup-version">${options}</select>${icon("keyboard-arrow-down")}</span></label>` : "") +
				(record?.versions.length > 1 ? '<label class="review-check" hidden><input type="checkbox" id="backup-compare">与最近的磁盘版本对比</label>' : "") +
				`<div id="backup-diff" aria-live="polite"></div>`,
				(record ? btn("backup-export", "导出此版本", "download", "secondary") : "") +
				btn("backup-restore", "恢复为新私稿", "settings-backup-restore", "primary"), true);
			let snapshot, transport, request = 0;
			const picker = box.querySelector("#backup-version");
			const compareLatest = box.querySelector("#backup-compare");
			const diff = box.querySelector("#backup-diff");
			const images = [];
			const release = () => images.splice(0).forEach(url => URL.revokeObjectURL(url));
			box.addEventListener("close", release, { once: true });
			let latestText;
			const read = async index => (await api("backupRead", {
				key: record.key, id: record.versions[index].id,
			})).entry;
			const load = async () => {
				const ticket = ++request;
				const index = Number(picker?.value || 0);
				if (compareLatest) compareLatest.parentElement.hidden = index === 0;
				const comparing = index > 0 && compareLatest?.checked;
				release();
				for (const button of box.querySelectorAll("footer button")) button.disabled = true;
				diff.textContent = "正在读取备份…";
				try {
					const entry = imported || await read(index);
					if (ticket !== request || !box.open) return;
					if (comparing && latestText == null) latestText = asText(await read(0));
					if (ticket !== request || !box.open) return;
					transport = entry;
					snapshot = unpack(entry);
					if (!index && record) latestText = asText(snapshot);
					const size = snapshot.files.reduce((sum, item) => sum + item.file.size, 0);
					const against = comparing ? "与最近磁盘版本的差异" : original ? "与浏览器中对应私稿的差异" : "将恢复以下内容";
					const comparison = comparing ? latestText : original ? asText(original) : null;
					const view = comparison == null
						? `<pre class="studio-diff">${escape(asText(snapshot, true))}</pre>`
						: diffHTML(lineDiff(comparison, asText(snapshot)));
					diff.innerHTML = `<p class="explain">${snapshot.files.length} 张暂存图片 · ${sizeOf(size)} · ${against}。恢复会创建副本，已有私稿和项目文件保持不变。</p>` + view;
					if (snapshot.files.length) {
						const strip = document.createElement("div");
						strip.className = "backup-images";
						for (const { name, file } of snapshot.files) {
							const img = new Image();
							img.alt = img.title = name;
							img.decoding = "async";
							img.src = URL.createObjectURL(file);
							images.push(img.src);
							strip.append(img);
						}
						diff.firstElementChild.after(strip);
					}
					for (const button of box.querySelectorAll("footer button")) button.disabled = false;
				} catch (error) {
					if (ticket === request) diff.textContent = error.message;
				}
			};
			if (picker) picker.onchange = load;
			if (compareLatest) compareLatest.onchange = load;
			if (record) box.querySelector("#backup-export").onclick = () => download(transport);
			handle(box, "#backup-restore", async () => {
				const newDraft = await recoverDraft(snapshot);
				box.close();
				let message = "已恢复为新私稿，请在私稿箱中打开";
				if (autoBackup()) {
					try { await backupDraft(api, newDraft); }
					catch { message = "已在私稿箱恢复，副本未能写入磁盘。原备份仍保留。"; }
				}
				await refresh();
				toast(message);
			});
			await load();
		}
		for (const trigger of main.querySelectorAll("[data-backup]"))
			trigger.onclick = () => run(() => compare(drafts[trigger.dataset.backup]));
		for (const trigger of main.querySelectorAll("[data-purge]"))
			trigger.onclick = () => run(async () => {
				const item = drafts[trigger.dataset.purge];
				if (!confirm("永久移除「" + (item.versions[0].title || "未命名私稿") + "」的全部磁盘版本和备份图片？浏览器中的私稿和项目文件会保留。")) return;
				await api("backupRemove", { key: item.key, version: item.version });
				await refresh();
			});
		q("#backup-import").onclick = () => q("#backup-file").click();
		q("#backup-file").onchange = event => run(async () => {
			const file = event.target.files[0];
			event.target.value = "";
			if (!file) return;
			if (file.size > 32 * 1024 * 1024) throw new Error("备份文件超过 32 MB");
			let pack;
			try { pack = JSON.parse(await file.text()); }
			catch { throw new Error("备份文件格式不正确"); }
			await compare(null, (await api("backupInspect", { pack })).entry);
		});
	};
	await refresh();
}
