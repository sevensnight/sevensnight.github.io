import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
	existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import sharp from "sharp";

export class EditorError extends Error {
	constructor(message, status = 400) {
		super(message);
		this.status = status;
	}
}

export function ensure(valid, message, status) {
	if (!valid) throw new EditorError(message, status);
}

export function text(value, max = 200, required = false) {
	ensure(typeof value === "string" && !value.includes("\0") && value.length <= max, "文本长度或格式不正确");
	const result = value.trim();
	ensure(!required || result, "请填写必填字段");
	return result;
}

export function tags(value) {
	ensure(Array.isArray(value) && value.length <= 50, "标签格式不正确");
	return [...new Set(value.map(tag => text(tag, 80)).filter(Boolean))];
}

export function day(value) {
	ensure(typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
		Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value), "日期无效");
	return value;
}

export function address(value, image = false) {
	const url = text(value, 1500);
	if (!url) return "";
	if (image && /^\/(?!\/)/.test(url) && !url.includes("\\")) return url;
	ensure(/^https?:\/\/[^\s\\]+$/i.test(url) && URL.canParse(url) && !new URL(url).username && !new URL(url).password,
		"请使用有效的 HTTP 或 HTTPS 链接");
	return url;
}

export function slug(value) {
	const name = text(value, 90, true);
	ensure(/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(name), "标识只能使用文字、数字、短横线和下划线");
	return segment(name);
}

export function segment(value) {
	ensure(typeof value === "string" && value && !/^[.\s]|[. ]$|[<>:"/\\|?*\u0000-\u001f]/.test(value) &&
		!/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(value), "文件名无效");
	return value;
}

// All callers pass a canonical root, followed by individual path components.
// Check every existing ancestor, including Windows junctions and dangling links.
export function safe(root, ...parts) {
	let file = root;
	for (const part of parts) {
		file = join(file, segment(part));
		const stat = lstatSync(file, { throwIfNoEntry: false });
		if (!stat) continue;
		ensure(!stat.isSymbolicLink() && (stat.isDirectory() || (stat.isFile() && stat.nlink === 1)) &&
			relative(file, realpathSync.native(file)) === "", "拒绝访问链接或特殊文件");
	}
	const rel = relative(root, file);
	ensure(rel !== ".." && !rel.startsWith(".." + sep) && resolve(root, rel) === file, "路径超出项目目录");
	return file;
}

export function revision(data) {
	return createHash("sha256").update(data).digest("hex");
}

export function fileVersion(file) {
	return existsSync(file) ? revision(readFileSync(file)) : null;
}

// Stage files next to their destinations, then publish the metadata last.
// A second editor must reload if it changed the same source in the meantime.
export function commitFiles(changes) {
	const staged = [];
	const created = [];
	const directories = [];
	const replaced = [];
	let complete = false;
	try {
		for (const { path, version, data } of changes) {
			ensure(fileVersion(path) === version, "文件已变动或同名文件已存在，请先重新加载", 409);
			const missing = [];
			for (let dir = dirname(path); !existsSync(dir) && dirname(dir) !== dir; dir = dirname(dir)) {
				missing.push(dir);
			}
			for (const dir of missing.reverse()) {
				mkdirSync(dir);
				directories.push(dir);
			}
			// Explicit null removes an existing, version-checked file within the
			// same rollback boundary as any replacement files and Markdown edits.
			if (data === null) {
				ensure(version, "原文件不存在");
				staged.push({ path, version, temp: null });
				continue;
			}
			const temp = join(dirname(path), ".edit-" + randomUUID());
			staged.push({ path, version, temp });
			writeFileSync(temp, data, { flag: "wx" });
		}
		for (const { path, version, temp } of staged) {
			ensure(fileVersion(path) === version, "文件已在其他地方修改，请重新加载", 409);
			const original = version === null ? null : readFileSync(path);
			if (temp === null) unlinkSync(path);
			else renameSync(temp, path);
			if (original === null) created.push(path);
			else replaced.push({ path, data: original });
		}
		complete = true;
	} catch (error) {
		for (const { path, data } of replaced.reverse()) writeFileSync(path, data);
		for (const path of created) unlinkSync(path);
		throw error;
	} finally {
		for (const { temp } of staged) if (temp && existsSync(temp)) unlinkSync(temp);
		// Only remove empty folders created by this save. Never recursively
		// delete a folder another process may have populated in the meantime.
		if (!complete) for (const dir of directories.reverse()) {
			try { rmdirSync(dir); } catch { /* leave nonempty or busy folders alone */ }
		}
	}
}

export function photoName(value) {
	ensure(typeof value === "string" && /^photo-[a-f0-9]{16}\.webp$/.test(value), "图片文件名无效");
	return value;
}

export async function photos(uploads = []) {
	ensure(Array.isArray(uploads) && uploads.length <= 20, "一次最多上传 20 张图片");
	const result = new Map();
	for (const upload of uploads) {
		const name = photoName(upload?.name);
		ensure(!result.has(name) && typeof upload.data === "string" && upload.data.length <= 16 * 1024 * 1024,
			"单张图片不能超过 12 MB，且文件名不能重复");
		const data = Buffer.from(upload.data, "base64");
		try {
			const image = sharp(data, { limitInputPixels: 40_000_000, failOn: "warning" });
			const meta = await image.metadata();
			ensure(["jpeg", "png", "webp", "heif"].includes(meta.format) && (meta.pages ?? 1) === 1, "仅支持单帧图片");
			const buffer = await image.rotate().resize({ width: 2560, height: 2560, fit: "inside", withoutEnlargement: true })
				.webp({ quality: 88 }).toBuffer();
			result.set(name, buffer);
		} catch {
			throw new EditorError("图片无效、分辨率过高或格式不支持，请使用 JPG、PNG、WebP 或 AVIF 静态图");
		}
	}
	return result;
}

export async function thumbnail(file, size) {
	ensure(/\.(?:jpe?g|png|webp|avif)$/i.test(basename(file)) && existsSync(file), "未找到可预览的图片", 404);
	// Avoid retaining a libvips file handle when Windows users replace a cover.
	const small = size === "list";
	const buffer = await sharp(await readFile(file), { limitInputPixels: 40_000_000 }).rotate()
		.resize({ width: small ? 224 : 720, height: small ? 224 : 720, fit: "inside", withoutEnlargement: true })
		.webp({ quality: small ? 76 : 82 }).toBuffer();
	return { src: "data:image/webp;base64," + buffer.toString("base64") };
}
