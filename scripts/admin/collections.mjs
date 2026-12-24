import { existsSync, readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import sharp from "sharp";
import { address, commitFiles, day, ensure, fileVersion, photos, revision, safe, slug, tags, text, thumbnail } from "./files.mjs";

const tables = new Map([
	["anime", "localAnimeList"],
	["friends", "friendsData"],
	["diary", "diaryData"],
]);

// Read literal data, never import/evaluate a user's .ts file in the editor.
function literal(node) {
	if (ts.isStringLiteralLike(node)) return node.text;
	if (ts.isNumericLiteral(node)) return Number(node.text);
	if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal);
	if (ts.isObjectLiteralExpression(node)) {
		const result = Object.create(null);
		for (const field of node.properties) {
			ensure(ts.isPropertyAssignment(field) && ts.isIdentifier(field.name), "此数据文件含有表达式，请使用源码编辑器");
			result[field.name.text] = literal(field.initializer);
		}
		return result;
	}
	ensure(false, "非静态数据，请使用源码编辑器");
}

function table(root, kind) {
	ensure(tables.has(kind), "未知列表");
	const path = safe(root, "src", "data", kind + ".ts");
	const raw = readFileSync(path, "utf8");
	const source = ts.createSourceFile(kind + ".ts", raw, ts.ScriptTarget.Latest, true);
	const declaration = source.statements.filter(ts.isVariableStatement)
		.flatMap(item => [...item.declarationList.declarations])
		.find(item => item.name.getText(source) === tables.get(kind));
	const array = declaration?.initializer;
	ensure(array && ts.isArrayLiteralExpression(array) && !source.parseDiagnostics.length, "无法安全地修改数据文件");
	const items = literal(array);
	return { array, items, path, raw, source, version: revision(raw) };
}

export function listTable(root, kind) {
	const { items, version } = table(root, kind);
	return { items, version };
}

function validate(kind, item) {
	const str = (key, max = 200, required = false) => text(item[key] ?? "", max, required);
	const link = key => address(str(key, 1500), true);
	if (kind === "diary") {
		const date = str("date", 40, true);
		ensure(Number.isFinite(Date.parse(date)), "请填写正确的时间");
		ensure(Array.isArray(item.images ?? []) && (item.images ?? []).length <= 30, "图片列表无效");
		return {
			content: str("content", 10000, true), date, location: str("location"), mood: str("mood"),
			images: (item.images ?? []).map(url => address(url, true)), tags: tags(item.tags ?? []),
		};
	}
	const title = str("title", 200, true);
	if (kind === "friends") return {
		title, desc: str("desc", 1000), imgurl: link("imgurl"), siteurl: address(str("siteurl", 1500, true)),
		tags: tags(item.tags ?? []),
	};
	const { status, rating, progress, totalEpisodes } = item;
	ensure(["watching", "completed", "planned"].includes(status), "追番状态不正确");
	ensure(Number.isFinite(rating) && rating >= 0 && rating <= 10, "评分应在 0 到 10 之间");
	ensure([progress, totalEpisodes].every(n => Number.isInteger(n) && n >= 0 && n < 100000) &&
		(!totalEpisodes || progress <= totalEpisodes), "集数必须是非负整数，观看进度不能超过总集数");
	return {
		title, status, rating, cover: link("cover"), description: str("description", 5000),
		episodes: str("episodes"), year: str("year"), genre: tags(item.genre ?? []), studio: str("studio"),
		link: address(str("link", 1500)), progress, totalEpisodes, startDate: str("startDate"), endDate: str("endDate"),
	};
}

function serialize(value) {
	return JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
}

export function saveItem(root, { kind, index, version, data }) {
	const { items, path, raw, array, source, version: actual } = table(root, kind);
	ensure(actual === version, "列表已更新，请重新加载", 409);
	ensure(index === null || (Number.isInteger(index) && index >= 0 && index < items.length), "没有此条目");
	ensure(data && typeof data === "object", "请填写内容");
	const previous = items[index];
	const item = validate(kind, { ...previous, ...data });
	const newline = raw.includes("\r\n") ? "\r\n" : "\n";
	const edits = [];
	if (previous) {
		const node = array.elements[index];
		const missing = [];
		for (const [key, value] of Object.entries(item)) {
			if (JSON.stringify(previous[key]) === JSON.stringify(value)) continue;
			const field = node.properties.find(field => field.name.text === key);
			if (field) edits.push([field.initializer.getStart(source), field.initializer.end, serialize(value)]);
			else if (value && (!Array.isArray(value) || value.length)) missing.push(key + ": " + serialize(value) + ",");
		}
		if (missing.length) {
			const at = node.getStart(source) + 1;
			edits.push([at, at, newline + "\t\t" + missing.join(newline + "\t\t")]);
		}
	} else {
		const id = kind === "anime" ? {} : { id: Math.max(0, ...items.map(entry => entry.id)) + 1 };
		const lines = Object.entries({ ...id, ...item }).map(([key, value]) => "\t\t" + key + ": " + serialize(value) + ",");
		const at = array.end - 1;
		const separator = array.elements.length && !array.elements.hasTrailingComma ? "," : "";
		const leading = raw[at - 1] === "\n" ? "" : newline;
		edits.push([at, at, separator + leading + ["\t{", ...lines, "\t},", ""].join(newline)]);
	}
	let next = raw;
	for (const [start, end, replacement] of edits.sort((a, b) => b[0] - a[0])) {
		next = next.slice(0, start) + replacement + next.slice(end);
	}
	if (next !== raw) commitFiles([{ path, version, data: next }]);
	return { ...listTable(root, kind), index: index ?? items.length };
}

const albumRoot = ["public", "images", "albums"];
const image = /\.(?:png|jpe?g|avif|webp)$/i;

function album(root, id) {
	const dir = safe(root, ...albumRoot, id);
	const path = safe(root, ...albumRoot, id, "info.json");
	if (!existsSync(path)) return null;
	const raw = readFileSync(path, "utf8");
	const info = JSON.parse(raw);
	if (info.password || info.passwordHint || info.mode === "external") return null;
	const files = readdirSync(dir, { withFileTypes: true })
		.filter(item => item.isFile() && image.test(item.name) && !/^cover\.(jpg|webp)$/.test(item.name))
		.map(item => item.name);
	const cover = ["cover.webp", "cover.jpg"].find(name => existsSync(safe(root, ...albumRoot, id, name)));
	const { title = id, date = "", location = "", description = "", tags = [], hidden = false } = info;
	return {
		info,
		item: { id, title, date, location, description, tags, hidden, files, cover, version: revision(raw) },
	};
}

export function listAlbums(root) {
	const path = safe(root, ...albumRoot);
	if (!existsSync(path)) return [];
	return readdirSync(path, { withFileTypes: true }).flatMap(entry => {
		if (!entry.isDirectory() || entry.name.startsWith(".")) return [];
		const value = album(root, entry.name);
		return value ? [value.item] : [];
	});
}

export function albumPhoto(root, { id, name, size }) {
	const existing = album(root, id)?.item;
	ensure(existing && (existing.files.includes(name) || existing.cover === name), "未找到图片");
	return thumbnail(safe(root, ...albumRoot, id, name), size);
}

export async function saveAlbum(root, { id, data, version, uploads, cover }) {
	const folder = id ?? slug(data?.id);
	const parts = [...albumRoot, folder];
	const dir = safe(root, ...parts);
	const existing = id ? album(root, id) : null;
	ensure(id ? existing && version === existing.item.version : !existsSync(dir), "相册已变动或标识已存在", 409);
	const info = {
		...existing?.info,
		title: text(data.title, 200, true), date: day(data.date), location: text(data.location ?? ""),
		description: text(data.description ?? "", 2000), tags: tags(data.tags ?? []), hidden: data.hidden === true,
	};
	const buffers = await photos(uploads);
	const changes = [];
	for (const [name, buffer] of buffers) {
		changes.push({ path: safe(root, ...parts, name), version: null, data: buffer });
	}
	const chosen = cover || existing?.item.cover || buffers.keys().next().value;
	ensure(chosen, "请先为相册添加图片");
	if (chosen !== existing?.item.cover) {
		ensure(buffers.has(chosen) || existing?.item.files.includes(chosen), "相册封面不存在");
		const source = buffers.get(chosen) ?? readFileSync(safe(root, ...parts, chosen));
		const path = safe(root, ...parts, "cover.webp");
		const coverVersion = fileVersion(path);
		const resized = await sharp(source, { limitInputPixels: 40_000_000 }).rotate()
			.resize({ width: 1400, height: 1050, fit: "inside", withoutEnlargement: true }).webp({ quality: 87 }).toBuffer();
		changes.push({ path: safe(root, ...parts, "cover.webp"), version: coverVersion, data: resized });
	}
	commitFiles([...changes, {
		path: safe(root, ...parts, "info.json"), version: existing?.item.version ?? null,
		data: JSON.stringify(info, null, 2) + "\n",
	}]);
	return album(root, folder).item;
}
