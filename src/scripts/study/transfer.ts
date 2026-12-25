import type { ReadingPosition } from "../reading-position";
import { parseCodeAnchor } from "../../utils/reading-key.mjs";
import type { ReadingEntry } from "./catalog";
import type { Bookmark, MarkType, PageState } from "./library";

// Only these settings belong to a portable reader profile. Session tokens,
// decryption state, audio URLs and other site storage never leave the browser.
export const settingLabels = {
	theme: "明暗模式", hue: "主题色相", wallpaperMode: "壁纸模式",
	overlayOpacity: "壁纸透明度", overlayBlur: "壁纸模糊", overlayCardOpacity: "卡片透明度",
	fullscreenOpacity: "全屏透明度", fullscreenBlur: "全屏模糊", wavesEnabled: "波浪效果",
	bannerTitleEnabled: "横幅标题", carouselMode: "横幅轮播", sakuraEnabled: "樱花动效",
	ultrawidePostLayout: "超宽屏布局", "blog:reading-settings": "阅读设置",
};
export type Setting = keyof typeof settingLabels;
export const groups = {
	pages: "书架与历史", marks: "划线与笔记", progress: "阅读进度", favorites: "音乐收藏", settings: "主题与阅读设置",
};
export type Group = keyof typeof groups;
type SavedMark = Omit<Bookmark, "id" | "path">;
export interface DataArticle extends PageState {
	position?: ReadingPosition;
	marks?: SavedMark[];
}
export interface ReaderData {
	format: "sevensnight.reader";
	version: 2;
	articles: DataArticle[];
	music?: { queue: string; ids: string[] };
	settings?: Partial<Record<Setting, string>>;
}
export type Resolution = "keep" | "import" | "combine";
export interface Difference {
	group: Group;
	status: "new" | "duplicate" | "conflict" | "unavailable" | "invalid";
	label: string;
	before?: string;
	after?: string;
	page?: PageState;
	mark?: Bookmark;
	combined?: string;
	position?: { path: string; value: ReadingPosition };
	favorite?: string;
	setting?: { key: Setting; value: string };
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const stamp = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v < 8640000000000000;
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !v.includes("\0");
const numberIn = (n: unknown, min: number, max: number) => typeof n === "number" && n >= min && n <= max;
const settingKeys = Object.keys(settingLabels) as Setting[];
export function validSetting(key: string, raw: unknown): string | undefined {
	if (!Object.hasOwn(settingLabels, key) || !text(raw, 1500)) return;
	switch (key) {
		case "theme": return /^(?:dark|light)$/.test(raw) ? raw : undefined;
		case "wallpaperMode": return /^(?:none|overlay|fullscreen|banner)$/.test(raw) ? raw : undefined;
		case "carouselMode": return /^(?:on|off|auto)$/.test(raw) ? raw : undefined;
		case "hue": return /^\d{1,3}$/.test(raw) && +raw <= 360 ? String(+raw) : undefined;
		case "overlayBlur":
		case "fullscreenBlur": return /^\d{1,2}(?:\.\d+)?$/.test(raw) && +raw <= 50 ? raw : undefined;
		case "overlayOpacity":
		case "overlayCardOpacity":
		case "fullscreenOpacity": return /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(raw) ? raw : undefined;
		case "blog:reading-settings": {
			try {
				const prefs = JSON.parse(raw);
				if (!object(prefs)) return;
				const { size, code, leading, width, paper, numbers } = prefs;
				if (!numberIn(size, 90, 140) || !numberIn(code, 85, 135) || !numberIn(leading, 1.4, 2.3) ||
					!numberIn(width, 640, 1200) || typeof paper !== "boolean" || typeof numbers !== "boolean") return;
				return JSON.stringify({ size, code, leading, width, paper, numbers });
			} catch { return; }
		}
		default: return /^(?:true|false)$/.test(raw) ? raw : undefined;
	}
}

export function validFavorite(value: unknown): value is string {
	if (!text(value, 512)) return false;
	if (/^id\/[a-zA-Z0-9_.-]{1,96}$/.test(value)) return true;
	// Local files without an ID are keyed by [title, artist], never a URL.
	if (!value.startsWith("[")) return false;
	try {
		const pair = JSON.parse(value);
		return Array.isArray(pair) && pair.length === 2 && pair.every(v =>
			text(v, 240) && !/(?:https?:|file:|blob:|data:|[\\/\u0000-\u001f])/i.test(v)) && JSON.stringify(pair) === value;
	} catch { return false; }
}

export function readProfile(storage: Pick<Storage, "getItem">) {
	const settings: ReaderData["settings"] = {};
	for (const key of settingKeys) {
		const value = validSetting(key, storage.getItem(key));
		if (value !== undefined) settings[key] = value;
	}
	return settings;
}

export function selectedData(data: ReaderData, include: Set<Group>): ReaderData {
	const articles: DataArticle[] = [];
	for (const item of data.articles) {
		const row: DataArticle = { path: item.path };
		if (include.has("pages")) {
			if (item.favorite) row.favorite = true;
			if (item.later) row.later = true;
			if (item.visitedAt) row.visitedAt = item.visitedAt;
		}
		if (include.has("marks") && item.marks?.length) row.marks = item.marks;
		if (include.has("progress") && item.position) row.position = item.position;
		if (Object.keys(row).length > 1) articles.push(row);
	}
	return { format: "sevensnight.reader", version: 2, articles,
		music: include.has("favorites") ? data.music : undefined,
		settings: include.has("settings") ? data.settings : undefined };
}

function pathOf(raw: unknown, origin: string) {
	if (!text(raw, 2048) || !raw || /[\u0000-\u001f\\]/.test(raw) || raw.startsWith("//")) return;
	try {
		const url = new URL(raw, origin);
		if (!["http:", "https:"].includes(url.protocol) || url.search || url.hash || url.username || url.password) return;
		if (url.origin !== origin && url.origin !== "https://sevensnight.github.io" &&
			!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return;
		return decodeURIComponent(url.pathname).replace(/\/$/, "");
	} catch { return; }
}
const types = ["passage", "code", "heading", "formula", "image"];
function markFrom(raw: unknown, path: string): Bookmark | undefined {
	if (!object(raw)) return;
	const { anchor, type, note, label, time } = raw;
	if (typeof type !== "string" || !types.includes(type) || !text(anchor, 1024) || !anchor ||
		/[\r\n]/.test(anchor) || !text(note, 6000) || !text(label, 2400) || !stamp(time)) return;
	if (type === "passage" && !/^passage-(?:[a-z\d]{1,8}\.\d{1,5}\.\d{1,7}-){2}[a-z\d]{1,8}$/.test(anchor)) return;
	if (type === "code" && (!anchor.startsWith("code-") || !parseCodeAnchor(anchor))) return;
	return { path, id: path + "#" + anchor, type: type as MarkType, label, anchor, note, time };
}
const pageInfo = (page?: PageState) => !page ? "" : [
	page.favorite && "收藏", page.later && "稍后读", page.visitedAt && new Date(page.visitedAt).toLocaleString("zh-CN"),
].filter(Boolean).join(" · ");

// Resolve all imported paths through today's *public* catalogue, including
// valid aliases. The JSON file cannot supply a storage key or a fetch target.
export function compareData(
	input: unknown, local: ReaderData, catalog: ReadingEntry[], origin: string,
	parsePosition: (raw: unknown) => ReadingPosition | null,
) {
	const legacy = object(input) && input.version === 1 && !input.format;
	if (!object(input) || (!legacy && (input.format !== "sevensnight.reader" || input.version !== 2)) ||
		!Array.isArray(input.articles) || input.articles.length > 10000)
		throw new Error("请选择阅读中心导出的 JSON 备份，支持旧版阅读记录。");
	const index = new Map<string, { path: string; title: string }>();
	for (const entry of catalog) {
		const target = new URL(entry.paths[0], origin);
		if (target.origin !== origin || target.search || target.hash) continue;
		for (const alias of entry.paths) {
			const key = pathOf(alias, origin);
			if (key) index.set(key, { path: target.pathname, title: entry.title });
		}
	}
	const articles = new Map(local.articles.map(a => [a.path, a]));
	const diff: Difference[] = [];
	const invalid = (group: Group, label: string) => diff.push({ group, status: "invalid", label });
	const incoming = new Map<string, PageState & { title: string; position?: ReadingPosition; marks: unknown[] }>();
	let total = 0;
	for (const row of input.articles) {
		if (!object(row)) { invalid("pages", "文章记录格式有误"); continue; }
		const key = pathOf(legacy ? row.url : row.path, origin);
		const article = key && index.get(key);
		if (!article) {
			diff.push({ group: "pages", status: "unavailable", label: key?.slice(0, 140) || "站外或无效的文章地址" });
			continue;
		}
		const { path, title } = article;
		// An old URL and its current permalink may both appear in a backup.
		// Group by today's path without losing distinct notes on either one.
		if (!incoming.has(path)) incoming.set(path, { path, title, marks: [] });
		const group = incoming.get(path)!;
		if (row.favorite === true) group.favorite = true;
		if (row.later === true) group.later = true;
		if (stamp(row.visitedAt)) group.visitedAt = Math.max(group.visitedAt || 0, row.visitedAt);
		const progress = legacy && row.progress ? { heading: "", ratio: 0, percent: row.progress, byPercent: true } : row.position;
		if (progress != null) {
			const value = parsePosition(progress);
			if (!value) invalid("progress", title);
			else if (!group.position) group.position = value;
			else {
				const same = JSON.stringify(value) === JSON.stringify(group.position);
				if (!same && (value.savedAt ?? 0) > (group.position.savedAt ?? 0)) group.position = value;
				diff.push({ group: "progress", label: same ? title : title + " · 同一文章有多份进度，已跳过其余记录",
					status: same ? "duplicate" : "invalid" });
			}
		}
		if (row.marks === undefined) continue;
		if (!Array.isArray(row.marks)) { invalid("marks", title); continue; }
		total += row.marks.length;
		if (total > 30000) throw new Error("笔记数量超出单次导入上限，请拆分备份。");
		for (const item of row.marks) group.marks.push(item);
	}
	for (const row of incoming.values()) {
		const { path, title } = row;
		const saved = articles.get(path);
		if (row.favorite === true || row.later === true || stamp(row.visitedAt)) {
			const page = { path, favorite: !!saved?.favorite || row.favorite === true,
				later: !!saved?.later || row.later === true,
				visitedAt: Math.max(saved?.visitedAt || 0, stamp(row.visitedAt) ? row.visitedAt : 0) || undefined };
			const changed = !!saved?.favorite !== page.favorite || !!saved?.later !== page.later || saved?.visitedAt !== page.visitedAt;
			diff.push({ group: "pages", label: title, status: changed ? "new" : "duplicate",
				page, before: pageInfo(saved), after: pageInfo(page) });
		}
		if (row.position) {
			const value = row.position;
			const existing = saved?.position;
			const same = existing && existing.percent === value.percent &&
				(legacy || (existing.heading === value.heading && existing.ratio === value.ratio &&
					JSON.stringify(existing.point) === JSON.stringify(value.point) && !!existing.manual === !!value.manual));
			diff.push({ group: "progress", label: title, status: !existing ? "new" : same ? "duplicate" : "conflict",
				before: existing && existing.percent + "%", after: value.percent + "%", position: { path, value } });
		}
		if (!row.marks.length) continue;
		const marks = new Map(saved?.marks?.map(m => [m.anchor, m]));
		const anchors = new Map<string, string>();
		for (const raw of row.marks) {
			const mark = markFrom(raw, path);
			if (!mark) { invalid("marks", title); continue; }
			const existing = marks.get(mark.anchor);
			const label = title + " · " + mark.label.slice(0, 90);
			if (anchors.has(mark.anchor)) {
				diff.push({ group: "marks", label, status: anchors.get(mark.anchor) === mark.note ? "duplicate" : "invalid" });
				continue;
			}
			anchors.set(mark.anchor, mark.note);
			const combined = existing?.note && mark.note ? existing.note + "\n\n" + mark.note : "";
			const matches = existing && ("\n\n" + existing.note + "\n\n").includes("\n\n" + mark.note + "\n\n");
			const status = !existing || (!existing.note && mark.note) ? "new" :
				matches || !mark.note ? "duplicate" : "conflict";
			diff.push({ group: "marks", label, status, mark, before: existing?.note, after: mark.note,
				combined: combined && combined.length <= 6000 ? combined : undefined });
		}
	}
	if (!legacy && input.music) {
		const music = input.music;
		if (!object(music) || !local.music || music.queue !== local.music.queue ||
			!Array.isArray(music.ids) || music.ids.length > 30000) invalid("favorites", "歌单不同或格式有误");
		else {
			const ids = new Set(local.music.ids);
			for (const favorite of music.ids) {
				if (!validFavorite(favorite)) { invalid("favorites", "无效的收藏标识"); continue; }
				diff.push({ group: "favorites", label: favorite, status: ids.has(favorite) ? "duplicate" : "new", favorite });
				ids.add(favorite);
			}
		}
	}
	if (!legacy && input.settings) {
		if (!object(input.settings)) invalid("settings", "无效的偏好设置");
		else for (const [name, raw] of Object.entries(input.settings)) {
			const value = validSetting(name, raw);
			const key = name as Setting;
			if (value === undefined) { invalid("settings", "忽略不支持的设置"); continue; }
			const before = local.settings?.[key];
			diff.push({ group: "settings", label: settingLabels[key], before, after: value, setting: { key, value },
				status: before === undefined ? "new" : before === value ? "duplicate" : "conflict" });
		}
	}
	return diff;
}
