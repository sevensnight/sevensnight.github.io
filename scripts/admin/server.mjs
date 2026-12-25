import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { musicPlayerConfig } from "../../src/config/musicConfig.ts";
import { isMusicCatalog } from "../../src/utils/music-catalog.ts";
import { collectFreeTracks } from "../prepare-music.mjs";
import { editorTheme } from "./theme.mjs";
import { albumPhoto, listAlbums, listTable, saveAlbum, saveItem } from "./collections.mjs";
import { commitFiles, EditorError, ensure, revision, safe } from "./files.mjs";
import { getPost, linkedTitles, listPosts, postIssues, postThumbnail, preview, savePost } from "./posts.mjs";

const assets = new Map([
	["/", ["index.html", "text/html"]],
	["/style.css", ["style.css", "text/css"]],
	["/admin.js", ["admin.js", "text/javascript"]],
	["/code-note-edit.js", ["code-note-edit.js", "text/javascript"]],
	["/code-notes.js", ["../../src/scripts/code-notes.js", "text/javascript"]],
	["/pickers.js", ["pickers.js", "text/javascript"]],
	["/studio.css", ["studio.css", "text/css"]],
	...["studio", "drafts", "data", "typography", "layout-measure", "preview", "resources", "publish"].map(name => ["/" + name + ".js", [name + ".js", "text/javascript"]]),
	["/palette.js", ["palette.js", "text/javascript"]],
	["/theme-worker.js", ["theme-worker.js", "text/javascript"]],
]);
const iconNames = [
	"article-outline", "book-outline", "photo-library-outline", "movie-outline", "headphones-outline", "groups-outline", "fact-check-outline",
	"left-panel-close", "left-panel-open", "menu", "chevron-right", "chevron-left", "north-east",
	"light-mode-outline", "computer-outline", "dark-mode-outline", "add", "close", "save-outline", "arrow-back",
	"grid-view-outline", "view-list-outline", "search", "filter-list", "arrow-downward", "keyboard-arrow-down",
	"edit-outline", "bookmark-outline", "star", "drafts-outline", "queue-music", "folder-outline", "calendar-month-outline",
	"sync", "check", "check-circle", "error-outline", "cloud-upload-outline", "description-outline",
	"edit-note", "vertical-split-outline", "visibility-outline", "tune", "format-h2", "format-bold", "format-italic",
	"format-list-bulleted", "format-quote", "code", "add-comment-outline", "link", "image-outline",
	"history", "settings-backup-restore", "delete-outline", "save-as-outline", "lock-person-outline",
	"inventory-2-outline", "folder-open-outline", "file-present-outline", "image-search-outline",
	"compare-arrows", "open-in-new", "download", "arrow-forward", "keyboard-arrow-right",
	"desktop-windows-outline", "tablet-android-outline", "phone-android-outline", "find-in-page-outline",
	"publish", "warning-outline", "verified-outline", "schedule", "link-off", "done-all", "manage-search",
];

function sprite() {
	const icons = createRequire(import.meta.url)("@iconify-json/material-symbols/icons.json").icons;
	return '<svg xmlns="http://www.w3.org/2000/svg">' + iconNames.map(name =>
		`<symbol id="${name}" viewBox="0 0 24 24">${icons[name + "-rounded"].body}</symbol>`,
	).join("") + "</svg>";
}

function snapshot(root) {
	const path = safe(root, "public", "music", "playlist.json");
	const source = readFileSync(path, "utf8");
	const data = JSON.parse(source);
	ensure(isMusicCatalog(data, musicPlayerConfig.id), "歌单文件格式或歌单编号不匹配");
	const tracks = data.tracks.map(({ title, artist }) => ({ title, artist }));
	return { tracks, version: revision(source) };
}

function checkChanges(root) {
	const report = postIssues(root);
	try {
		const status = execFileSync("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--renames"],
			{ cwd: root, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
		const files = status.split("\0").filter(Boolean);
		report.changes = 0;
		for (let i = 0; i < files.length; i++) {
			const item = files[i];
			// With -z, a rename or copy has a separate NUL-delimited source path.
			if (/[RC]/.test(item.slice(0, 2))) i++;
			report.changes++;
			const path = item.slice(3);
			if (/^(?:.D|D.)/.test(item)) report.issues.push("有文件待删除，请确认 " + path);
			else if (/(?:^|\/)(?:\.env(?:\.|$)|\.edit-|.*\.(?:pem|key|bak|tmp|log|cmd|ps1|bundle|zip)$|(?:tmp|screenshots|playwright-report)\/)/i.test(path) ||
				/^(?:\?\?|A.)/.test(item) && !path.includes("/") && /\.(?:md|py|mjs|png|jpe?g|json)$/i.test(path)) {
				report.issues.push("请确认是否需要提交 " + path);
			}
		}
	} catch {
		report.issues.push("无法读取 Git 工作区状态");
	}
	try {
		report.tracks = snapshot(root).tracks.length;
	} catch {
		report.issues.push("本地已筛选歌单缺失或格式无效");
	}
	return report;
}

function workspace(root, refresh, server, backupDirectory) {
	let pending;
	let backups;
	let media;
	let publisher;
	server.once("close", () => publisher?.close());
	let refreshing = false;
	return async input => {
		if (typeof input?.action === "string" && input.action.startsWith("backup")) {
			backups ??= (await import("./draft-backups.mjs")).createDraftBackups(root, backupDirectory);
			return backups(input);
		}
		if (typeof input?.action === "string" && input.action.startsWith("publish")) {
			publisher ??= (await import("./publish.mjs")).createPublisher(root);
			return publisher(input);
		}
		if (typeof input?.action === "string" && input.action.startsWith("resource")) {
			media ??= (await import("./resources.mjs")).createMedia(root);
			return media(input);
		}
		switch (input?.action) {
			case "posts": return { items: listPosts(root) };
			case "post": return getPost(root, input.id);
			case "linkedTitles": return linkedTitles(root,input.id);
			case "savePost": return savePost(root, input);
			case "preview": return input.full
				? (await import("./render.mjs")).renderArticle(root, input.body, input.checkLayout === true) : preview(input.body);
			case "postImage": return postThumbnail(root, input);
			case "list": return listTable(root, input.kind);
			case "saveItem": return saveItem(root, input);
			case "albums": return { items: listAlbums(root) };
			case "saveAlbum": return saveAlbum(root, input);
			case "albumPhoto": return albumPhoto(root, input);
			case "check": return checkChanges(root);
			case "music": return snapshot(root);
			case "refreshMusic": {
				ensure(!refreshing && musicPlayerConfig.freeOnly && musicPlayerConfig.server === "netease" &&
					musicPlayerConfig.type === "playlist" && musicPlayerConfig.mode === "meting", "请检查歌单模式或等待上一次刷新完成");
				refreshing = true;
				pending = undefined;
				try {
					const current = snapshot(root);
					const { catalog, counts } = await refresh(musicPlayerConfig.id);
					ensure(isMusicCatalog(catalog, musicPlayerConfig.id) && catalog.tracks.length, "没有新的可用曲目，保留现有歌单");
					pending = { version: current.version, catalog, id: randomBytes(16).toString("hex") };
					return { id: pending.id, counts, before: current.tracks.length, after: catalog.tracks.length };
				} catch (error) {
					if (error instanceof EditorError) throw error;
					throw new EditorError("无法更新曲目权限信息，已保留现有歌单", 502);
				} finally {
					refreshing = false;
				}
			}
			case "applyMusic": {
				ensure(pending && pending.id === input.id, "请先重新筛选歌单", 409);
				commitFiles([{ path: safe(root, "public", "music", "playlist.json"), version: pending.version,
					data: JSON.stringify(pending.catalog) + "\n" }]);
				pending = undefined;
				return snapshot(root);
			}
			default: throw new EditorError("未知操作", 404);
		}
	};
}

async function jsonBody(request) {
	const limit = 32 * 1024 * 1024;
	ensure(request.headers["content-type"]?.split(";")[0] === "application/json", "需要 JSON 请求", 415);
	ensure(Number(request.headers["content-length"] ?? 0) <= limit, "文件过大，请分批上传", 413);
	let length = 0;
	const chunks = [];
	for await (const chunk of request) {
		length += chunk.length;
		ensure(length <= limit, "文件过大，请分批上传", 413);
		chunks.push(chunk);
	}
	try {
		return JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch {
		throw new EditorError("请求格式错误");
	}
}

export function createEditor(directory, refresh = collectFreeTracks, { backupDirectory } = {}) {
	const root = realpathSync.native(directory);
	const token = randomBytes(32).toString("hex");
	const icons = sprite();
	let scenery;
	const theme = editorTheme(root);
	const server = createServer(async (request, response) => {
		response.setHeader("Cache-Control", "no-store");
		response.setHeader("X-Content-Type-Options", "nosniff");
		response.setHeader("Referrer-Policy", "no-referrer");
		response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
		response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
		response.setHeader("Content-Type", "application/json; charset=utf-8");
		try {
			const host = "127.0.0.1:" + request.socket.localPort;
			ensure(request.socket.remoteAddress === "127.0.0.1" && request.headers.host === host, "仅接受本机连接", 403);
			const origin = request.headers.origin;
			ensure(!origin || origin === "http://" + host, "来源不匹配", 403);
			// Vite forwards a single numeric preference over loopback. Browser requests
			// cannot use this channel or read any editor data through it.
			if (request.method === "POST" && request.url === "/preview-hue") {
				ensure(!origin && !request.headers["sec-fetch-site"], "只接受本地开发服务", 403);
				const value = request.headers["x-sn-preview-hue"];
				ensure(typeof value === "string" && /^\d{1,3}$/.test(value) && Number(value) <= 360, "色相无效");
				const time = Number(request.headers["x-sn-preview-time"]);
				ensure(Number.isSafeInteger(time) && Math.abs(time - Date.now()) < 30000, "预览更新已过期");
				theme.preview(Number(value), Math.min(time, Date.now()));
				response.writeHead(204);
				return response.end();
			}
			if (request.method === "GET") {
				if (/^\/(?:article-frame(?:\.css)?|article-theme\.css|article-cjk\.woff2|fonts\/KaTeX_[a-zA-Z0-9-]+\.woff2)$/.test(request.url)) {
					return (await import("./article-frame.mjs")).articleAsset(root, request.url, response);
				}
				if (request.url === "/theme-events") {
					ensure(request.headers["sec-fetch-site"] === "same-origin" || origin === "http://" + host, "来源不匹配", 403);
					return theme.subscribe(response);
				}
				if (request.url === "/icons.svg") {
					response.setHeader("Content-Type", "image/svg+xml");
					return response.end(icons);
				}
				if (request.url === "/avatar.png") {
					response.setHeader("Content-Type", "image/png");
					return response.end(readFileSync(safe(root, "public", "favicon", "avatar-64.png")));
				}
				if (request.url === "/brand.woff2") {
					response.setHeader("Content-Type", "font/woff2");
					return response.end(readFileSync(new URL("../../src/assets/fonts/candy-beans.woff2", import.meta.url)));
				}
				if (request.url === "/scenery.webp") {
					// One lightweight copy in memory for the sidebar. No generated file in the project.
					scenery ??= sharp(readFileSync(new URL("../../public/assets/mobile-banner/6.webp", import.meta.url)))
						.resize({ width: 500, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
					response.setHeader("Content-Type", "image/webp");
					return response.end(await scenery);
				}
				const asset = assets.get(request.url);
				ensure(asset, "页面不存在", 404);
				const [name, type] = asset;
				response.setHeader("Content-Type", type + "; charset=utf-8");
				const body = readFileSync(new URL(name, import.meta.url), "utf8");
				if (name !== "index.html") return response.end(body);
				return response.end(body.replace("__EDITOR_TOKEN__", token).replace("__SITE_THEME__", theme.snapshot())
					.replace("__WORKSPACE__", revision(root).slice(0, 24)));
			}
			ensure(request.url === "/api" && request.method === "POST", "不支持的操作", 405);
			ensure(origin === "http://" + host && request.headers["x-editor-token"] === token, "本地会话已失效，请刷新页面", 403);
			const data = await handle(await jsonBody(request));
			response.end(JSON.stringify(data));
		} catch (error) {
			response.statusCode = error instanceof EditorError ? error.status : 500;
			response.end(JSON.stringify({ error: error instanceof EditorError ? error.message : "本地文件格式或读写异常，请检查文件和权限" }));
		}
	});
	const handle = workspace(root, refresh, server, backupDirectory);
	server.once("close", () => theme.close());
	return server;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	const server = createEditor(fileURLToPath(new URL("../../", import.meta.url)));
	server.on("error", error => {
		console.error(error.code === "EADDRINUSE" ? "本地管理端口 4399 已被占用" : "无法启动本地管理服务");
		process.exitCode = 1;
	});
	server.listen(4399, "127.0.0.1", () => console.log("本地博客管理已启动  http://127.0.0.1:4399/  ·  Ctrl+C 停止"));
}
