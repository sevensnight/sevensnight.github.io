import { btn, dialog, diffHTML, escapeHTML, handle, icon, iconButton, lineDiff, when } from "./studio.js";

let opening;
function openStore() {
	if (!opening)
		opening = new Promise((resolve, reject) => {
			const request = indexedDB.open("sn-editor-drafts:" + document.documentElement.dataset.workspace, 1);
			request.onupgradeneeded = () => {
				const db = request.result;
				db.createObjectStore("drafts", { keyPath: "key" });
				const history = db.createObjectStore("history", { keyPath: "id", autoIncrement: true });
				history.createIndex("doc", "doc");
			};
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	return opening;
}
const result = request =>
	new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
async function transaction(mode, action) {
	const db = await openStore();
	const tx = db.transaction(["drafts", "history"], mode);
	const done = new Promise((resolve, reject) => {
		tx.oncomplete = resolve;
		tx.onabort = () => reject(tx.error || new Error("本地存储未完成"));
	});
	try {
		const output = await action(tx.objectStore("drafts"), tx.objectStore("history"));
		await done;
		return output;
	} catch (error) {
		try {
			tx.abort();
		} catch {
			/* transaction already finished */
		}
		await done.catch(() => {});
		throw error;
	}
}

const readonly = action => transaction("readonly", action);
const mutate = action => transaction("readwrite", action);
const versions = (history, doc) => result(history.index("doc").getAll(doc));
const fields = {
	title: "标题",
	published: "发布",
	updated: "更新",
	permalink: "地址",
	category: "分类",
	tags: "标签",
	description: "摘要",
	image: "图片",
	series: "系列",
	seriesOrder: "序号",
	draft: "草稿",
	pinned: "置顶",
	comment: "评论",
};

export function asText(snap, compact = false) {
	return (
		Object.entries(fields)
			.filter(([key]) => !compact || (snap.data[key] != null && snap.data[key] !== ""))
			.map(([key, label]) => [label, snap.data[key] ?? ""].join("  "))
			.join("\n") +
		(compact && !snap.files.length ? "" : "\n附件  ") +
		snap.files.map(item => item.name).join(", ") +
		"\n\n" +
		snap.body
	);
}
const same = (a, b) => a && b && asText(a) === asText(b);
function checkVersion(existing, stamp) {
	if ((existing?.stamp || null) !== stamp)
		throw new Error("另一标签页已经更改了这份私稿。请先另存副本或重新打开。");
}

async function record(history, doc, entry, label) {
	const prior = await versions(history, doc);
	if (same(prior.at(-1), entry)) return;
	const { body, data, files, time } = entry;
	history.add({ doc, body, data, files, time, label });
	for (const item of prior.slice(0, -15)) history.delete(item.id);
}

export function draftCount() {
	return readonly(store => result(store.count()));
}

export function localDrafts() {
	return readonly(store => result(store.getAll()));
}

export async function recoverDraft(snapshot) {
	// Import into a fresh local slot, never overwrite an unsaved tab or write
	// the article to the project. Preserve its revision for divergence checks.
	const draft = { ...snapshot, key: crypto.randomUUID(), stamp: crypto.randomUUID(), manual: true, time: Date.now() };
	await mutate(async (store, history) => {
		await record(history, draft.postId || draft.key, draft, "备份恢复");
		store.add(draft);
	});
	return draft;
}

export const backupSetting = () => "sn:auto-backup:" + document.documentElement.dataset.workspace;
export function autoBackup() {
	try { return localStorage.getItem(backupSetting()) !== "off"; }
	catch { return true; }
}

const savedFiles = new WeakMap();
const encodeFile = file => new Promise((resolve, reject) => {
	const reader = new FileReader();
	reader.onerror = () => reject(new Error("无法读取暂存图片"));
	reader.onload = () => resolve(reader.result.split(",")[1]);
	reader.readAsDataURL(file);
});
export async function backupDraft(api, draft, checkpoint = true, force = false) {
	const files = [];
	for (const { name, file } of draft.files) {
		const cache = savedFiles.get(file);
		const ref = !force && cache?.key === draft.key ? { hash: cache.hash } : { data: await encodeFile(file) };
		files.push({ name, type: file.type, ...ref });
	}
	const { key, body, time, postId, base, data } = draft;
	try {
		const result = await api("backupSave", { checkpoint, entry: { key, body, time, postId, base, data, files } });
		draft.files.forEach(({ file }, i) => savedFiles.set(file, { key, hash: result.assets[i] }));
	} catch (error) {
		if (!force && files.some(file => file.hash)) return backupDraft(api, draft, checkpoint, true);
		throw error;
	}
}

export async function backupExisting(api, all = false) {
	const { drafts } = await api("backupList");
	const latest = new Map(drafts.map(item => [item.key, item.versions[0].time]));
	let count = 0;
	for (const entry of await localDrafts()) {
		if (!all && latest.get(entry.key) >= entry.time) continue;
		await backupDraft(api, entry);
		count++;
	}
	return count;
}

export async function showDrafts(main, header, resume, run) {
	const items = await localDrafts();
	items.sort((a, b) => b.time - a.time);
	main.dataset.kind = "drafts";
	main.innerHTML =
		header("私稿箱", items.length, btn("private-new", "新建私稿", "add", "primary")) +
		`<p class="explain">私稿保存在当前浏览器。${autoBackup() ? "已启用本机磁盘备份，" : "自动备份已关闭，"}可在「数据管理」中查看版本与恢复图片。</p>
		<div class="studio-list">${items
			.map(
				(item, i) =>
					`<div class="studio-row">
				<button class="studio-main" data-resume="${i}">
					<span class="studio-symbol">${icon(item.postId ? "history" : "lock-person-outline")}</span>
					<span><b>${escapeHTML(item.data.title || "未命名私稿")}</b>
					<small>${item.postId ? "文章副本" : item.manual ? "私人草稿" : "自动暂存"} · ${item.body.length} 字符 · ${item.files.length} 张图片</small></span>
				</button><time>${when(item.time)}</time>
				${iconButton("移除私稿", "delete-outline", `data-forget="${i}"`)}
			</div>`,
			)
			.join("")}</div>
		${items.length ? "" : `<div class="empty">${icon("drafts-outline")}<h2>还没有私稿</h2><p>写作时未保存的修改会在这里自动暂存。</p></div>`}`;
	main.querySelector("#private-new").onclick = () => run(() => resume(null));
	for (const trigger of main.querySelectorAll("[data-resume]")) {
		trigger.onclick = () => run(() => resume(items[trigger.dataset.resume]));
	}
	for (const trigger of main.querySelectorAll("[data-forget]")) {
		trigger.onclick = () =>
			run(async () => {
				const item = items[trigger.dataset.forget];
				if (!confirm("移除浏览器中的私稿和暂存图片？项目文件及已有磁盘备份会保留。")) return;
				await mutate(async (drafts, history) => {
					checkVersion(await result(drafts.get(item.key)), item.stamp);
					drafts.delete(item.key);
					if (!item.postId)
						for (const version of await versions(history, item.key)) history.delete(version.id);
				});
				await showDrafts(main, header, resume, run);
			});
	}
}

export function trackDraft({ form, post, recovery, signal, capture, restore, toast, privateMode, api }) {
	let key = recovery?.key || crypto.randomUUID();
	const original = capture();
	const base = recovery?.base ?? post?.version;
	const diverged = Boolean(post && base && base !== post.version);
	let stamp = recovery?.stamp || null;
	let last = recovery ?? original;
	let recorded = false,
		modified = false,
		finished = false;
	let revisionTime = 0,
		timer,
		serial = 0,
		queue = Promise.resolve();
	const status = form.querySelector("#changes");
	const doc = () => post?.id || key;
	function now() {
		return { ...capture(), postId: post?.id, base, key, time: Date.now() };
	}
	function message(text) {
		if (signal.aborted) return;
		status.textContent = text;
		status.title = text;
		status.dataset.saved = String(text !== "暂存失败");
	}
	function logFailure(error) {
		message("暂存失败");
		toast(
			error.message.includes("标签页") ? error.message : "浏览器存储不可用或空间不足。请立即另存内容。",
			true,
		);
	}
	function scheduleTask(task) {
		const next = queue.then(task);
		queue = next.catch(logFailure);
		return next;
	}
	// IndexedDB is the primary save. Disk write failures must never undo it.
	function flush(manual = false, fork = false) {
		clearTimeout(timer);
		if (finished || (!modified && !manual)) return queue;
		const snapshot = now();
		const seq = serial;
		return scheduleTask(async () => {
			if (finished) return;
			if (fork) {
				key = crypto.randomUUID();
				stamp = null;
			}
			const next = { ...snapshot, key, manual: manual || last.manual, stamp: crypto.randomUUID() };
			const checkpoint = manual || snapshot.time - revisionTime >= 90000;
			await mutate(async (drafts, history) => {
				checkVersion(await result(drafts.get(key)), stamp);
				if (post && !recorded) await record(history, doc(), original, "打开时");
				if (checkpoint) await record(history, doc(), next, manual ? "手动暂存" : "自动暂存");
				drafts.put(next);
			});
			recorded = true;
			if (checkpoint) revisionTime = snapshot.time;
			stamp = next.stamp;
			last = next;
			let diskFailed = false;
			if (autoBackup()) {
				try { await backupDraft(api, next, checkpoint); }
				catch (error) {
					diskFailed = true;
					toast("已在浏览器暂存，磁盘备份失败。" + error.message, true);
				}
			}
			if (serial === seq) {
				modified = false;
				message(diskFailed ? "仅浏览器暂存" : "已暂存 " + when(next.time).slice(-5));
			}
			return !diskFailed;
		});
	}
	function schedule() {
		if (finished) return;
		modified = true;
		serial++;
		delete status.dataset.saved;
		clearTimeout(timer);
		timer = setTimeout(() => {
			void flush().catch(() => {});
		}, 1500);
	}
	const leave = () => {
		if (!finished && modified) void flush().catch(() => {});
	};
	document.addEventListener(
		"visibilitychange",
		() => {
			if (document.hidden) leave();
		},
		{ signal },
	);
	window.addEventListener("pagehide", leave, { signal });
	signal.addEventListener("abort", leave, { once: true });

	async function saved(postId) {
		finished = true;
		clearTimeout(timer);
		const current = now();
		try {
			await queue;
			await mutate(async (drafts, history) => {
				if (!post) {
					for (const item of await versions(history, key)) history.put({ ...item, doc: postId });
				} else if (!recorded) await record(history, postId, original, "打开时");
				await record(history, postId, current, "写入项目");
				if (stamp && (await result(drafts.get(key)))?.stamp === stamp) drafts.delete(key);
			});
		} catch {
			toast("文章已写入，版本历史未能更新。", true);
		}
	}

	async function compare() {
		const current = now();
		await queue;
		const records = await readonly(async (drafts, history) => {
			const old = (await versions(history, doc())).reverse();
			const pending = post
				? (await result(drafts.getAll())).filter(row => row.postId === post.id && row.key !== key)
				: [];
			return [...pending.map(item => ({ ...item, label: "未写入的副本" })), ...old];
		});
		if (diverged) records.unshift({ ...original, label: "当前项目文件" });
		else if (post && !records.some(item => same(item, original)))
			records.push({ ...original, label: "打开时" });
		const all = [{ ...current, label: "当前编辑" }, ...records];
		const label = item => escapeHTML(item.label + " · " + when(item.time));
		const options = all.map((item, i) => `<option value="${i}">${label(item)}</option>`).join("");
		const picker = (name, id) =>
			`<label>${name}<span class="select-shell"><select id="${id}">${options}</select>${icon("keyboard-arrow-down")}</span></label>`;
		const box = dialog(
			"版本历史",
			`<div class="revision-compare">${picker("对比基准", "compare-from")}${picker("查看版本", "compare-to")}</div>
			<div id="revision-diff"></div>`,
			btn("version-copy", "另存副本", "save-as-outline", "secondary") +
				btn("restore-draft", "恢复到编辑器", "settings-backup-restore", "primary"),
			true,
		);
		const from = box.querySelector("#compare-from"),
			to = box.querySelector("#compare-to");
		const target = box.querySelector("#revision-diff");
		to.value = String(
			Math.max(
				0,
				all.findIndex((entry, index) => index && !same(entry, current)),
			),
		);
		function draw() {
			const picked = all[to.value];
			box.querySelector("#restore-draft").disabled = same(picked, current);
			const lines = lineDiff(asText(all[from.value]), asText(picked));
			target.innerHTML =
				`<p class="explain">${picked.files.length} 张暂存图片 · ${picked.body.length} 字符 · 只替换编辑区内容，手动保存后才写入项目。</p>` +
				diffHTML(lines);
		}
		from.onchange = to.onchange = draw;
		draw();
		handle(box, "#version-copy", async () => {
			await flush(true, true);
			box.close();
			toast("已将当前内容另存为一份私稿");
		});
		handle(box, "#restore-draft", async () => {
			const old = all[to.value];
			await flush(true);
			restore(old);
			box.close();
			toast("已恢复到编辑区，原版本已保留");
		});
	}

	form.querySelector("#draft-history").onclick = () => compare().catch(logFailure);
	form.querySelector("#keep-draft").onclick = () => {
		void flush(true)
			.then(ok => { if (ok) toast("已存入本机私稿箱"); })
			.catch(() => {});
	};
	if (recovery) {
		restore(recovery);
		if (diverged) {
			const box = dialog(
				"项目文件已有变化",
				"<p>私稿基于较早的文件。已载入私稿，项目里的修改仍然保留。请先对比两个版本。</p>",
				btn("compare-conflict", "查看差异", "compare-arrows", "primary"),
			);
			box.querySelector("#compare-conflict").onclick = () => {
				box.close();
				void compare().catch(logFailure);
			};
		}
	} else if (post) {
		void readonly(drafts => result(drafts.getAll()))
			.then(items => {
				if (
					!signal.aborted &&
					!modified &&
					items.some(item => item.postId === post.id && !same(item, original))
				) {
					message("有未写入的副本");
					form.querySelector("#draft-history").classList.add("pending-version");
				}
			})
			.catch(logFailure);
	}
	if (privateMode) form.querySelector("h1").textContent = post ? "编辑私稿" : "私人草稿";
	async function verify() {
		// Never write a stale private copy after another tab saved or removed it.
		await queue;
		if (stamp) checkVersion(await readonly(drafts => result(drafts.get(key))), stamp);
	}
	return { schedule, flush, saved, leave, diverged, verify };
}
