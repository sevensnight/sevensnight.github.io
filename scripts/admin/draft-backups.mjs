import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import sharp from "sharp";
import { commitFiles, ensure, fileVersion, photoName, revision, safe, segment } from "./files.mjs";

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
const digest = /^[a-f\d]{64}$/;
const imageFormats = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp", "image/avif": "heif" };
const allowed = new Set("title published updated description image category tags draft pinned comment series seriesOrder permalink".split(" "));
const MB = 1024 * 1024;
const limit = 16;

function outside(root, path) {
	const rel = relative(root, path);
	ensure(rel.startsWith(".." + sep) || isAbsolute(rel), "私稿备份位置必须在项目外");
}

function folder(root, base) {
	outside(root, base);
	mkdirSync(base, { recursive: true, mode: 0o700 });
	const path = safe(realpathSync.native(base), "drafts-" + revision(root).slice(0, 20));
	outside(root, path);
	if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
	return path;
}

function validate(entry) {
	ensure(entry && typeof entry.key === "string" && uuid.test(entry.key), "私稿标识无效");
	ensure(typeof entry.body === "string" && Buffer.byteLength(entry.body) <= 4 * MB, "私稿正文超过 4 MB");
	ensure(entry.data && typeof entry.data === "object" && !Array.isArray(entry.data), "私稿信息无效");
	const data = {};
	for (const [k, v] of Object.entries(entry.data)) {
		ensure(allowed.has(k) && (["draft", "pinned", "comment"].includes(k) ?
			typeof v === "boolean" : typeof v === "string" && v.length <= 65536), "私稿字段无效");
		data[k] = v;
	}
	ensure(typeof data.title === "string" && data.title.length <= 240, "标题不正确");
	ensure(Number.isSafeInteger(entry.time) && entry.time > 0 && entry.time < 8640000000000000, "日期无效");
	ensure(Array.isArray(entry.files) && entry.files.length <= 20, "一次最多备份 20 张图片");
	const { key, body, time, postId, base } = entry;
	if (postId !== undefined) {
		ensure(typeof postId === "string" && postId.length <= 1024 && /\.md$/i.test(postId), "原文标识无效");
		for (const part of postId.split("/")) segment(part);
	}
	ensure(base === undefined || (typeof base === "string" && digest.test(base)), "文章版本无效");
	return { key, data, body, time, postId, base };
}

async function imageBytes(file) {
	ensure(typeof file.data === "string" && file.data.length <= 16 * MB && file.data.length > 0, "图片不可用或超过 12 MB");
	const bytes = Buffer.from(file.data, "base64");
	ensure(bytes.toString("base64") === file.data, "图片编码无效");
	const meta = await sharp(bytes, { limitInputPixels: 40_000_000 }).metadata().catch(() => null);
	ensure(meta?.format && meta.format === imageFormats[file.type] && (meta.pages ?? 1) === 1, "请使用 JPG、PNG、WebP 或 AVIF 静态图片");
	return bytes;
}

function read(file, max, hash) {
	ensure(existsSync(file) && statSync(file).size <= max, "备份文件丢失或大小异常");
	const bytes = readFileSync(file);
	if (hash) ensure(revision(bytes) === hash, "备份文件已损坏，未恢复");
	return bytes;
}

function manifest(dir, key) {
	ensure(typeof key === "string" && uuid.test(key), "私稿标识无效");
	const path = safe(dir, key, "index.json");
	const contents = existsSync(path) ? read(path, MB) : null;
	const items = contents ? JSON.parse(contents.toString("utf8")) : [];
	ensure(Array.isArray(items) && items.length <= limit &&
		items.every(item => typeof item?.id === "string" && digest.test(item.id) &&
			typeof item.stamp === "string" && digest.test(item.stamp) && typeof item.title === "string" &&
			Number.isSafeInteger(item.time) && item.time > 0 && item.time < 8640000000000000 &&
			Number.isSafeInteger(item.length) && item.length >= 0 && typeof item.checkpoint === "boolean" &&
			Array.isArray(item.assets) && item.assets.length === item.count && item.count <= 20 &&
			item.assets.every(hash => typeof hash === "string" && digest.test(hash))),
		"备份目录无效");
	return { items, path, version: contents ? revision(contents) : null };
}

// A snapshot stores original bytes separately so editing a single character
// never re-encodes or duplicates every image. The small index is replaced last.
async function prepare(entry, dir, items = []) {
	const value = validate(entry);
	const pending = new Map();
	const files = [];
	const names = new Set();
	let size = 0;
	for (const file of entry.files) {
		const name = photoName(file?.name);
		ensure(!names.has(name) && Object.hasOwn(imageFormats, file.type), "图片重复或格式无效");
		names.add(name);
		let hash, length;
		if (dir && file.data === undefined) {
			hash = file.hash;
			ensure(typeof hash === "string" && digest.test(hash) && items.some(row => row.assets.includes(hash)),
				"图片需要重新备份", 409);
			length = read(safe(dir, entry.key, hash + ".blob"), 12 * MB, hash).length;
		} else {
			const bytes = await imageBytes(file);
			hash = revision(bytes);
			length = bytes.length;
			pending.set(hash, bytes);
		}
		size += length;
		ensure(size <= 20 * MB, "私稿图片总量超过 20 MB");
		files.push({ name, type: file.type, hash, size: length });
	}
	return { value: { ...value, files }, pending, size };
}

function restore(dir, key, id, items) {
	const row = items.find(record => record.id === id);
	ensure(row, "没有找到此版本", 404);
	const data = JSON.parse(read(safe(dir, key, id + ".json"), 8 * MB, id).toString("utf8"));
	const entry = validate(data);
	ensure(key === entry.key, "私稿标识不匹配");
	const files = data.files.map(file => {
		ensure(row.assets.includes(file.hash) && Object.hasOwn(imageFormats, file.type), "图片记录损坏");
		const bytes = read(safe(dir, key, file.hash + ".blob"), 12 * MB, file.hash);
		return { name: photoName(file.name), type: file.type, data: bytes.toString("base64") };
	});
	return { ...entry, files };
}

function removeUnused(dir, key, items, keep) {
	const retained = new Set(keep.flatMap(row => [row.id, ...row.assets]));
	const stale = new Map();
	for (const row of items) {
		const drop = (hash, extension) => {
			if (retained.has(hash)) return;
			const path = safe(dir, key, hash + extension);
			if (existsSync(path)) stale.set(path, { path, version: hash, data: null });
		};
		drop(row.id, ".json");
		for (const hash of row.assets) drop(hash, ".blob");
	}
	return [...stale.values()];
}

export function createDraftBackups(root, base = join(homedir(), ".local", "share", "SevensNight")) {
	return async input => {
		const dir = folder(root, base);
		if (input.action === "backupList") {
			const drafts = [];
			let unreadable = 0;
			for (const name of readdirSync(dir)) {
				if (!uuid.test(name)) continue;
				try {
					const { items, version } = manifest(dir, name);
					if (!items.length) continue;
					drafts.push({ key: name, version, versions: items.map(({ assets, ...row }) => row) });
				} catch { unreadable++; }
			}
			return { directory: dir, drafts, unreadable, limit };
		}
		if (input.action === "backupInspect") {
			const pack = input.pack;
			ensure(pack?.format === "sevensnight.draft" && pack.version === 1, "请选择私稿备份文件");
			const { value, pending } = await prepare(pack.entry);
			const files = value.files.map(({ name, type, hash }) => ({ name, type, data: pending.get(hash).toString("base64") }));
			return { entry: { ...value, files } };
		}
		const key = input.entry?.key || input.key;
		const { items, path, version } = manifest(dir, key);
		if (input.action === "backupRead") return { entry: restore(dir, key, input.id, items) };
		if (input.action === "backupRemove") {
			ensure(version && input.version === version, "磁盘备份已更新，请刷新后再试", 409);
			commitFiles([...removeUnused(dir, key, items, []), { path, version, data: null }]);
			return {};
		}
		ensure(input.action === "backupSave", "没有这项备份操作");
		const { value, pending, size } = await prepare(input.entry, dir, items);
		const data = Buffer.from(JSON.stringify(value));
		ensure(data.length <= 8 * MB, "私稿超过可备份大小");
		const id = revision(data);
		const assets = value.files.map(x => x.hash);
		const stamp = revision(JSON.stringify({ ...value, time: 0 }));
		const same = items[0]?.stamp === stamp && (!input.checkpoint || items[0].checkpoint);
		ensure(same || !items[0] || items[0].time <= value.time, "已有更新的磁盘版本，未覆盖", 409);
		const row = { id, stamp, title: value.data.title, time: value.time, count: value.files.length, size,
			length: value.body.length, assets, checkpoint: !!input.checkpoint };
		const keep = [row, ...items.filter(old => old.stamp !== stamp && old.checkpoint)].slice(0, limit);
		const changes = [];
		for (const [hash, bytes] of pending) {
			const path = safe(dir, key, hash + ".blob");
			const version = fileVersion(path);
			ensure(!version || version === hash, "磁盘图片已损坏");
			if (!version) changes.push({ path, version: null, data: bytes });
		}
		// A repeated save should verify the actual files, not just the index.
		// A missing image can be supplied again by the browser. Never replace a
		// corrupted file silently or report it as a successful backup.
		if (same) {
			read(safe(dir, key, items[0].id + ".json"), 8 * MB, items[0].id);
			if (changes.length) commitFiles([...changes, { path, version, data: JSON.stringify(items) }]);
			return { assets };
		}
		const snapshot = safe(dir, key, id + ".json");
		if (existsSync(snapshot)) read(snapshot, 8 * MB, id);
		else changes.push({ path: snapshot, version: null, data });
		commitFiles([...changes, ...removeUnused(dir, key, items, keep), { path, version, data: JSON.stringify(keep) }]);
		return { assets };
	};
}
