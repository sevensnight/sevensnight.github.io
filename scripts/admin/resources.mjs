import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix, relative } from "node:path";
import sharp from "sharp";
import {
	commitFiles,
	EditorError,
	ensure,
	fileVersion,
	revision,
	safe,
	slug,
	thumbnail,
} from "./files.mjs";
import { articleSource, getPost, listPosts } from "./posts.mjs";
import { references, replaceAt } from "./references.mjs";

const posts = "src/content/posts/";
const picture = /\.(?:png|webp|jpe?g|avif)$/i;
const resource =
	/\.(?:png|jpe?g|webp|avif|gif|svg|bmp|ico|txt|csv|pdf|zip|7z|rar|gz|tar|xlsx?|docx?|pptx?|jsonl|epub)$/i;
const blocked = /(?:^|\/)(?:\.|mt19937(?:[./]|$)|private(?:[./]|$)|secrets?(?:[./]|$)|music(?:\/|$))/i;
const roots = ["public/images/", "public/assets/", posts];
const maxBytes = 64 * 1024 * 1024;
const file = (root, path) => safe(root, ...path.split("/"));
const eligible = path =>
	roots.some(base => path.startsWith(base)) && resource.test(path) && !blocked.test(path);
const editable = path =>
	/^(?:public\/(?:images|assets\/md)|src\/content\/posts)\//.test(path) &&
	!/^public\/images\/albums\//i.test(path) &&
	!/\.svg$/i.test(path);
function walk(root, rel, visit) {
	const dir = file(root, rel);
	if (!existsSync(dir)) return;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const child = rel + "/" + entry.name;
		if (blocked.test(child) || entry.isSymbolicLink()) continue;
		if (entry.isDirectory()) walk(root, child, visit);
		else if (entry.isFile()) visit(child);
	}
}

function toAsset(url, id) {
	if (!url || /^(?:[a-z]+:|\/\/|#)/i.test(url)) return;
	try {
		const path = decodeURIComponent(url.split(/[?#]/, 1)[0]);
		if (/[\\:\0]/.test(path)) return;
		const result = path.startsWith("/")
			? posix.normalize("public" + path)
			: posix.join(posts, posix.dirname(id), path);
		if (eligible(result)) return result;
	} catch {
		/* Invalid escapes are reported by the publication check. */
	}
}
function repository(root, args, binary = false) {
	ensure(existsSync(join(root, ".git")), "当前目录没有 Git 历史");
	try {
		return execFileSync("git", ["--no-optional-locks", "--literal-pathspecs", ...args], {
			cwd: root,
			encoding: binary ? "buffer" : "utf8",
			timeout: 10000,
			windowsHide: true,
			maxBuffer: maxBytes,
			stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
		});
	} catch {
		throw new EditorError("无法读取本机 Git 历史，未改动文件");
	}
}

export function inventory(root) {
	const items = new Map(),
		sources = new Map(),
		folders = new Set();
	const keyOf = name => (process.platform === "win32" ? name.toLowerCase() : name);
	const rows = listPosts(root);
	for (const row of rows) folders.add(posix.dirname(posts + row.id));
	const allowed = path =>
		eligible(path) &&
		(!path.startsWith(posts) ||
			[...folders].some(folder => folder !== posts.slice(0, -1) && path.startsWith(folder + "/")));
	function item(path) {
		const key = keyOf(path);
		if (!items.has(key)) {
			const disk = file(root, path);
			const stat = existsSync(disk) && statSync(disk);
			const size = stat?.size ?? 0;
			const managed = editable(path) && size <= maxBytes;
			items.set(key, {
				path,
				size,
				stamp: stat ? [size, stat.mtimeMs, stat.ctimeMs] : null,
				image: picture.test(path),
				locked: !managed,
				missing: !stat,
				refs: [],
			});
		}
		return items.get(key);
	}
	for (const base of roots)
		walk(root, base.slice(0, -1), path => {
			if (allowed(path)) item(path);
		});
	for (const { id, title, draft } of rows) {
		const path = posts + id;
		const doc = articleSource(root, id);
		doc.links = references(doc.post, doc.raw);
		sources.set(path, doc);
		for (const link of doc.links) {
			const name = toAsset(link.url, id);
			if (!name || !allowed(name)) continue;
			const row = item(name);
			if (link.start < 0) row.locked = true;
			row.refs.push({ ...link, path, title, draft });
		}
	}
	// Site templates and data may construct links dynamically. Never rewrite
	// code, album manifests, or a system-managed resource from this workspace.
	for (const base of [
		"src/config",
		"src/data",
		"src/components",
		"src/pages",
		"src/styles",
		"src/content/spec",
	]) {
		walk(root, base, path => {
			if (!/\.(?:ts|astro|svelte|css|styl|md|json)$/i.test(path)) return;
			const raw = readFileSync(file(root, path), "utf8");
			for (const match of raw.matchAll(/\/(?:assets|images)\/[^"'`\s<>)\]}?#]+/g)) {
				const key = toAsset(match[0], "");
				const row = key && items.get(keyOf(key));
				if (!row) continue;
				row.locked = true;
				row.refs.push({
					path,
					title: posix.basename(path),
					type: "站点",
					line: raw.slice(0, match.index).split("\n").length,
				});
			}
		});
	}
	if (existsSync(join(root, ".git"))) {
		const deleted = repository(root, [
			"diff",
			"--no-ext-diff",
			"--name-only",
			"--diff-filter=D",
			"-z",
			"HEAD",
			"--",
			...roots,
		]);
		for (const name of deleted.split("\0")) if (name && allowed(name)) item(name);
	}
	const sizes = new Map();
	for (const row of items.values())
		if (!row.missing && row.size <= maxBytes) {
			if (!sizes.has(row.size)) sizes.set(row.size, []);
			sizes.get(row.size).push(row);
		}
	for (const group of sizes.values()) {
		if (group.length < 2) continue;
		const twins = new Map();
		for (const row of group) {
			const hash = fileVersion(file(root, row.path));
			if (!twins.has(hash)) twins.set(hash, []);
			twins.get(hash).push(row);
		}
		for (const match of twins.values())
			if (match.length > 1)
				for (const row of match) row.same = match.filter(r => r !== row).map(r => r.path);
	}
	for (const row of items.values()) {
		row.large = row.size > (row.image ? 1024 * 1024 : 5 * 1024 * 1024);
		row.unused = !row.missing && !row.refs.length && !row.locked;
		row.stamp = revision(JSON.stringify([row, row.refs.map(ref => sources.get(ref.path)?.version)]));
	}
	return {
		sources,
		items: [...items.values()].sort(
			(a, b) => Number(b.missing) - Number(a.missing) || b.size - a.size || a.path.localeCompare(b.path),
		),
	};
}

const publicRows = items =>
	items.map(row => ({
		...row,
		refs: row.refs.map(({ title, type, line, path, draft }) => ({ title, type, line, path, draft })),
	}));
function historyCopy(root, path) {
	const hash = repository(root, ["log", "-1", "--format=%H", "--diff-filter=AM", "--", path]).trim();
	ensure(/^[\da-f]{40,64}$/.test(hash), "本机 Git 历史里没有这份文件");
	const entry = repository(root, ["ls-tree", "-l", hash, "--", path]);
	const size = /^10064[45] blob [\da-f]+\s+(\d+)\t/.exec(entry)?.[1];
	ensure(size && Number(size) <= maxBytes, "历史版本不存在，或文件超过 64 MB");
	return { data: repository(root, ["cat-file", "blob", hash + ":" + path], true), hash };
}
function vault(root, outside, create) {
	const base = outside || join(homedir(), ".local", "share", "SevensNight");
	if (!create && !existsSync(base)) return;
	mkdirSync(base, { recursive: true, mode: 0o700 });
	const dir = safe(realpathSync.native(base), "media-" + revision(root).slice(0, 20));
	const rel = relative(root, dir);
	ensure(rel.startsWith("..") || /^[A-Z]:/i.test(rel), "备份位置必须在项目外");
	if (!existsSync(dir)) {
		if (!create) return;
		mkdirSync(dir, { mode: 0o700 });
	}
	return dir;
}
function recent(root, outside) {
	const dir = vault(root, outside, false);
	if (!dir) return [];
	return readdirSync(dir)
		.filter(
			id =>
				/^[a-f0-9-]{36}$/.test(id) &&
				existsSync(safe(dir, id, "record.json")) &&
				!existsSync(safe(dir, id, "restored")),
		)
		.map(id => {
			const { label, time, paths } = JSON.parse(readFileSync(safe(dir, id, "record.json"), "utf8"));
			return { id, label, time, paths };
		})
		.sort((a, b) => b.time - a.time);
}
function applyWithBackup(root, outside, plan) {
	const dir = vault(root, outside, true);
	const id = randomUUID();
	const backup = [];
	const files = plan.changes.map(({ path, version, data }, n) => {
		const disk = file(root, path);
		ensure(fileVersion(disk) === version, "文件已变化，请刷新后重试", 409);
		if (version) backup.push({ path: safe(dir, id, String(n)), version: null, data: readFileSync(disk) });
		return { path, before: version, after: data === null ? null : revision(data) };
	});
	const record = { files, label: plan.label, paths: plan.rows.map(row => row.path), time: Date.now() };
	// Keep the safety copy and its manifest in the same rollback boundary.
	commitFiles([
		...backup,
		{ path: safe(dir, id, "record.json"), version: null, data: JSON.stringify(record) },
		...plan.changes.map(entry => ({ ...entry, path: file(root, entry.path) })),
	]);
}
function undo(root, outside, id) {
	const dir = vault(root, outside, false);
	ensure(dir && recent(root, outside).some(row => row.id === id), "未找到备份");
	const { files } = JSON.parse(readFileSync(safe(dir, id, "record.json"), "utf8"));
	const changes = files.map(({ path, before, after }, n) => {
		if (path.startsWith(posts) && path.endsWith(".md")) getPost(root, path.slice(posts.length));
		else ensure(eligible(path) && editable(path), "不支持的还原范围");
		const data = before ? readFileSync(safe(dir, id, String(n))) : null;
		ensure(!data || revision(data) === before, "备份文件已变化");
		return { path: file(root, path), version: after, data };
	});
	commitFiles([...changes, { path: safe(dir, id, "restored"), version: null, data: "1" }]);
}

const operations = {
	rename: "批量改名",
	optimize: "优化为 WebP",
	remove: "移入回收站",
	restore: "从 Git 恢复",
};
function newURL(url, name) {
	const [, path, tail] = /^([^?#]*)(.*)$/s.exec(url);
	const pos = path.lastIndexOf("/") + 1;
	return path.slice(0, pos) + (path.includes("%") ? encodeURIComponent(name) : name) + tail;
}

async function prepare(root, { operation, selection, prefix }, current) {
	ensure(
		Object.hasOwn(operations, operation) &&
			Array.isArray(selection) &&
			selection.length > 0 &&
			selection.length <= 40,
		"请选择 1 至 40 个文件",
	);
	const picked = selection.map(({ path, stamp }) => {
		const row = current.items.find(row => row.path === path);
		ensure(
			row && row.stamp === stamp && !row.locked && row.missing === (operation === "restore"),
			"资源已变化或受保护，请重新选择",
			409,
		);
		return row;
	});
	ensure(
		new Set(picked).size === picked.length &&
			picked.reduce((n, row) => n + row.size, 0) <= 128 * 1024 * 1024,
		"文件重复或总大小超过 128 MB",
	);
	const changes = [],
		rows = [],
		edits = new Map(),
		destinations = new Set();
	for (const [index, item] of picked.entries()) {
		const { path, size, refs, stamp } = item;
		const version = fileVersion(file(root, path));
		let next = path,
			hash,
			data = null;
		if (operation === "restore") {
			({ data, hash } = historyCopy(root, path));
		} else if (operation === "rename") {
			const stem = slug(prefix) + (picked.length > 1 ? "-" + String(index + 1).padStart(2, "0") : "");
			const suffix = path.endsWith(".tar.gz") ? ".tar.gz" : posix.extname(path);
			next = posix.join(posix.dirname(path), stem + suffix);
			ensure(path !== next, "新文件名与原名相同");
			data = readFileSync(file(root, path));
		} else if (operation === "optimize") {
			ensure(item.image, "只可优化 JPG、PNG、WebP 和 AVIF 图片");
			const image = sharp(readFileSync(file(root, path)), {
				limitInputPixels: 40_000_000,
				failOn: "warning",
			});
			const meta = await image.metadata();
			ensure((meta.pages ?? 1) === 1, "已跳过动图，请选择静态图片");
			data = await image
				.rotate()
				.resize({ width: 2560, height: 2560, fit: "inside", withoutEnlargement: true })
				.webp({ quality: 88 })
				.toBuffer();
			next = path.slice(0, -posix.extname(path).length) + ".webp";
			if (data.length >= size) {
				rows.push({ path, stamp, skip: true, size, after: size, refs: [] });
				continue;
			}
		}
		ensure(!destinations.has(next.toLowerCase()), "操作产生重复文件名");
		destinations.add(next.toLowerCase());
		if (next !== path) {
			ensure(!existsSync(file(root, next)), "目标文件已存在，未覆盖 " + posix.basename(next));
			changes.push({ path: next, version: null, data });
			for (const ref of refs) {
				ensure(ref.start >= 0 && current.sources.has(ref.path), "含有无法安全改写的引用");
				if (!edits.has(ref.path)) edits.set(ref.path, []);
				edits.get(ref.path).push({ ...ref, value: newURL(ref.url, posix.basename(next)) });
			}
		}
		changes.push({ path, version, data: next === path ? data : null });
		rows.push({
			path,
			stamp,
			size,
			next: data && next,
			after: data?.length || 0,
			hash: hash?.slice(0, 9),
			refs: refs.map(({ title, path, type, line }) => ({ title, path, type, line })),
		});
	}
	for (const [path, replacements] of edits) {
		const { raw, version } = current.sources.get(path);
		changes.push({ path, version, data: replaceAt(raw, replacements) });
	}
	ensure(
		changes.reduce((sum, item) => sum + (item.data?.length || 0), 0) <= 144 * 1024 * 1024,
		"本次操作过大，请分批处理",
	);
	return { rows, changes, label: operations[operation], operation };
}

export function createMedia(root, outside) {
	let latest, pending, expiry;
	return async input => {
		switch (input.action) {
			case "resources": {
				const { items } = inventory(root);
				latest = items;
				return { items: publicRows(items), history: recent(root, outside) };
			}
			case "resourceThumb": {
				const row = latest?.find(item => item.path === input.path && item.stamp === input.stamp);
				ensure(row?.image && !row.missing && row.size <= maxBytes, "请刷新资源列表", 409);
				return thumbnail(file(root, row.path), input.size);
			}
			case "resourcePlan": {
				const plan = await prepare(root, input, inventory(root));
				const token = randomUUID();
				clearTimeout(expiry);
				pending = { plan, token, expires: Date.now() + 5 * 60_000 };
				expiry = setTimeout(() => {
					pending = undefined;
				}, 5 * 60_000).unref();
				return { token, rows: plan.rows, label: plan.label };
			}
			case "resourceApply": {
				ensure(
					pending &&
						pending.token === input.token &&
						pending.expires > Date.now() &&
						input.confirm === true,
					"请重新查看变更预览并确认",
					409,
				);
				const { plan } = pending;
				clearTimeout(expiry);
				pending = undefined;
				const { items } = inventory(root);
				for (const row of plan.rows)
					ensure(
						items.some(item => item.path === row.path && item.stamp === row.stamp),
						"资源或引用已变化，请重新预览",
						409,
					);
				ensure(plan.changes.length, "没有可执行的变更");
				applyWithBackup(root, outside, plan);
				latest = undefined;
				return { ok: true };
			}
			case "resourceUndo": {
				ensure(input.confirm === true, "请确认恢复");
				undo(root, outside, input.id);
				clearTimeout(expiry);
				latest = pending = undefined;
				return { ok: true };
			}
			default:
				throw new EditorError("未知的资源操作");
		}
	};
}
