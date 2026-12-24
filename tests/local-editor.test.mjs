import assert from "node:assert/strict";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import {
	albumPhoto,
	listAlbums,
	listTable,
	saveAlbum,
	saveItem,
} from "../scripts/admin/collections.mjs";
import { commitFiles, fileVersion, safe } from "../scripts/admin/files.mjs";
import { parseDate } from "../scripts/admin/pickers.js";
import {
	getPost,
	listPosts,
	postIssues,
	postThumbnail,
	preview,
	savePost,
} from "../scripts/admin/posts.mjs";
import { createEditor } from "../scripts/admin/server.mjs";
import { musicPlayerConfig } from "../src/config/musicConfig.ts";

function fixture(t) {
	const tmp = realpathSync.native(tmpdir());
	const root = mkdtempSync(join(tmp, "sevensnight-editor-"));
	t.after(() => {
		assert.equal(dirname(realpathSync.native(root)), tmp);
		rmSync(root, { recursive: true, force: true, maxRetries: 3 });
	});
	const put = (name, contents) => {
		const path = join(root, name);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, contents);
		return path;
	};
	return { root, put };
}

const sample = {
	data: { title: "照片", published: "2025-02-28", permalink: "gallery" },
	body: "第一段",
};

test("日期控件保留日历日期，允许数字键盘输入，拒绝不存在的日期", () => {
	for (const value of ["2025-09-26", "2025/9/26", " 2025.09.26 ", "20250926"]) {
		assert.equal(parseDate(value), "2025-09-26");
	}
	assert.equal(parseDate("2024/2/29"), "2024-02-29");
	assert.equal(parseDate("20000229"), "2000-02-29");
	assert.equal(parseDate("0001-01-01"), "0001-01-01");
	assert.equal(parseDate("9999-12-31"), "9999-12-31");
	for (const value of ["", "2025/02/29", "19000229", "2025-04-31", "2025-13-01",
		"2025-00-09", "2025-01-00", "0000-01-01", "202502", "2025.9/26", "2025-09-26Z"]) {
		assert.equal(parseDate(value), "", value);
	}
});

test("编辑器只接受本机同源、带会话标记的写入，不托管任意项目文件", async (t) => {
	const { root, put } = fixture(t);
	const old = { version: 1, playlistId: musicPlayerConfig.id, tracks: [] };
	const song = { id: 7, title: "数据示例", artist: "", pic: "", duration: 30 };
	const path = put("public/music/playlist.json", JSON.stringify(old));
	const server = createEditor(root, async () => ({
		catalog: { ...old, tracks: [song] },
		counts: { total: 2, vip: 1 },
	}));
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => server.close());
	const base = "http://127.0.0.1:" + server.address().port;
	const page = await fetch(base);
	const token = (await page.text()).match(/editor-token" content="([^"]+)"/)[1];
	assert.equal(page.headers.get("cache-control"), "no-store");
	const sprite = await (await fetch(base + "/icons.svg")).text();
	for (const name of ["save-outline", "arrow-downward", "grid-view-outline", "vertical-split-outline",
		"keyboard-arrow-down", "calendar-month-outline", "chevron-left", "chevron-right"]) {
		assert.ok(sprite.includes(`<symbol id="${name}"`));
	}
	const pickers = await fetch(base + "/pickers.js");
	assert.equal(pickers.status, 200);
	assert.match(pickers.headers.get("content-type"), /^text\/javascript/);
	assert.match(await pickers.text(), /export function bindPickers/);
	assert.equal((await fetch(base + "/.env.local")).status, 404);
	assert.equal((await fetch(base + "/api")).status, 404);
	assert.equal((await fetch(base + "/src/data/anime.ts")).status, 404);
	const send = (data, headers = {}) =>
		fetch(base + "/api", {
			method: "POST",
			body: JSON.stringify(data),
			headers: {
				Origin: base,
				"Content-Type": "application/json",
				"X-Editor-Token": token,
				...headers,
			},
		});
	const input = { action: "savePost", ...sample };
	assert.equal(
		(await send(input, { Origin: "https://example.com" })).status,
		403,
	);
	assert.equal((await send(input, { "X-Editor-Token": "wrong" })).status, 403);
	assert.equal(
		(await send(input, { "Content-Type": "text/plain" })).status,
		415,
	);
	assert.equal((await send({ action: "unknown" })).status, 404);
	assert.equal(listPosts(root).length, 0);
	assert.equal((await send(input)).status, 200);
	const next = await (await send({ action: "refreshMusic" })).json();
	assert.deepEqual(JSON.parse(readFileSync(path)), old);
	assert.equal((await send({ action: "applyMusic", id: "stale" })).status, 409);
	assert.equal((await send({ action: "applyMusic", id: next.id })).status, 200);
	assert.deepEqual(JSON.parse(readFileSync(path)).tracks, [song]);
	assert.equal((await send({ action: "applyMusic", id: next.id })).status, 409);
});

test("后台继承主题覆盖配置，只接受按顺序到达的本地开发色相", async (t) => {
	const { root, put } = fixture(t);
	put("src/config/siteConfig.ts", "export const siteConfig = { themeColor: { hue: 130, fixed: false } };");
	put("src/config/overrides/siteConfig.ts", "export default { themeColor: { hue: 0 } } as const;");
	const server = createEditor(root);
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	t.after(() => server.close());
	const url = "http://127.0.0.1:" + server.address().port;
	const palette = async () => {
		const html = await (await fetch(url)).text();
		return JSON.parse(html.match(/data-site-theme='([^']+)'/)[1]);
	};
	const preview = (hue, time, headers = {}) => fetch(url + "/preview-hue", {
		method: "POST",
		headers: { "X-SN-Preview-Hue": String(hue), "X-SN-Preview-Time": String(time), ...headers },
	});
	const time = Date.now() - 20;
	assert.deepEqual(await palette(), { hue: 0, fixed: false });
	assert.equal((await preview(30, time, { Origin: url })).status, 403);
	assert.equal((await preview(30, time, { Origin: "https://example.org" })).status, 403);
	assert.equal((await preview(30, time, { "Sec-Fetch-Site": "cross-site" })).status, 403);
	for (const value of [-1, 361, 0.1, "red", ""]) {
		assert.equal((await preview(value, time)).status, 400);
	}
	assert.equal((await preview(120, time - 60000)).status, 400);
	assert.equal((await preview(360, time)).status, 204);
	assert.equal((await preview(15, time - 1)).status, 204);
	assert.deepEqual(await palette(), { hue: 0, fixed: false, preview: 360, time });
	assert.equal((await preview(0, time + 1)).status, 204);
	assert.equal((await palette()).preview, 0);
});

test("草稿、原有 YAML、并发保存、同名路径和受保护文件", async (t) => {
	const { root, put } = fixture(t);
	const file = put(
		"src/content/posts/demo/test.md",
		[
			"---",
			"title: 初稿",
			"published: 2025-02-28",
			"author: 测试作者 # 原注释",
			"tags:",
			"  - one",
			"  - two",
			"licenseName: MIT",
			"draft: false",
			"---",
			"正文",
			"",
		].join("\r\n"),
	);
	put(
		"src/content/posts/locked.md",
		"---\ntitle: Protected\nencrypted: true\n---\nprivate",
	);
	put(
		"src/content/posts/key.md",
		"---\npasswordEnv: POST_PASSWORD_SAMPLE\n---\nprivate",
	);
	put("src/content/posts/unsupported.md", "---js\nmodule.exports = {}\n---\n");
	assert.deepEqual(
		listPosts(root).map((post) => post.id),
		["demo/test.md"],
	);
	assert.throws(() => getPost(root, "locked.md"));
	assert.throws(() => getPost(root, "key.md"));
	assert.throws(() => getPost(root, "../../other.md"));
	const current = getPost(root, "demo/test.md");
	const saved = await savePost(root, {
		...current,
		data: { title: "文章", tags: ["a", "b"], series: "春季", seriesOrder: 2 },
	});
	const raw = readFileSync(file, "utf8");
	assert.ok(raw.includes("author: 测试作者 # 原注释\r\n"));
	assert.ok(raw.includes("licenseName: MIT\r\n"));
	assert.equal(saved.body, "正文\r\n");
	assert.equal(saved.data.seriesOrder, 2);
	await assert.rejects(savePost(root, current), /重新加载/);
	const draft = await savePost(root, sample);
	assert.equal(draft.data.draft, true);
	assert.equal(draft.id, "gallery/gallery.md");
	await assert.rejects(savePost(root, sample));
	for (const permalink of [
		"../escape",
		"CON",
		"foo:bar",
		"archive",
		"mt19937",
		"a\\b",
	]) {
		await assert.rejects(
			savePost(root, { ...sample, data: { ...sample.data, permalink } }),
		);
	}
	await assert.rejects(
		savePost(root, {
			...sample,
			data: { ...sample.data, published: "2025-02-29" },
		}),
	);
});

test("文章列表只含封面信息，缩略图按视图缩放且不写回原图", async (t) => {
	const { root, put } = fixture(t);
	const src = "./images/cover.jpg";
	const input = await sharp({
		create: { width: 900, height: 450, channels: 3, background: "#d6ecff" },
	}).jpeg().toBuffer();
	const original = put("src/content/posts/demo/images/cover.jpg", input);
	put(
		"src/content/posts/demo/post.md",
		"---\ntitle: 随笔\npublished: 2025-02-28\npinned: true\nimage: " +
			src + "\n---\n文章正文",
	);
	const [post] = listPosts(root);
	assert.equal(post.image, src);
	assert.equal(post.pinned, true);
	assert.equal("body" in post, false);
	for (const [size, width] of [["list", 224], ["card", 720]]) {
		const image = await postThumbnail(root, { id: post.id, src, size });
		const meta = await sharp(Buffer.from(image.src.split(",")[1], "base64")).metadata();
		assert.deepEqual([meta.format, meta.width, meta.height], ["webp", width, width / 2]);
	}
	assert.deepEqual(readFileSync(original), input);
});

test("仅转换真实静态图片，未引用或无法解析的附件不写入项目", async (t) => {
	const { root, put } = fixture(t);
	const name = "photo-aaaaaaaaaaaaaaaa.webp";
	const src = "./images/" + name;
	const data = readFileSync(
		new URL("../public/favicon/avatar-64.png", import.meta.url),
	).toString("base64");
	const uploads = [{ name, data }];
	await assert.rejects(savePost(root, { ...sample, uploads }));
	await assert.rejects(
		savePost(root, { ...sample, body: src, uploads: [{ name, data: "AAAA" }] }),
	);
	assert.equal(existsSync(join(root, "src/content/posts/gallery")), false);
	const post = await savePost(root, {
		...sample,
		uploads,
		body: "![照片](" + src + ")",
		data: { ...sample.data, draft: false, image: src },
	});
	const file = join(root, "src/content/posts/gallery", src);
	assert.equal((await sharp(readFileSync(file)).metadata()).format, "webp");
	assert.deepEqual(postIssues(root).issues, []);
	await savePost(root, {
		...post,
		body: "[站内](/missing/) ![图](./missing.webp)",
	});
	assert.equal(postIssues(root).issues.length, 2);
	const album = await saveAlbum(root, {
		uploads,
		data: { id: "june", title: "六月", date: "2025-06-02" },
	});
	assert.equal(album.cover, "cover.webp");
	assert.deepEqual(album.files, [name]);
	assert.ok(
		(await albumPhoto(root, { id: album.id, name })).src.startsWith(
			"data:image/webp;base64,",
		),
	);
	put("public/images/albums/hidden/info.json", '{"password":"example"}');
	assert.equal(listAlbums(root).length, 1);
	await assert.rejects(saveAlbum(root, { id: "hidden", data: {} }));
	assert.throws(() =>
		albumPhoto(root, { id: album.id, name: "../hidden/cover.webp" }),
	);
});

test("保存中途冲突会还原原文件，清理本次新建的图片和空目录", (t) => {
	const { root, put } = fixture(t);
	const path = put("existing/info.json", "原文件");
	const photo = join(root, "existing", "new", "images", "test.webp");
	const version = fileVersion(path);
	assert.throws(
		() =>
			commitFiles([
				{ path, version, data: "替换" },
				{ path: photo, version: null, data: "图片样例" },
				{ path, version, data: "模拟提交过程中版本发生变化" },
			]),
		/已在其他地方修改/,
	);
	assert.equal(readFileSync(path, "utf8"), "原文件");
	assert.equal(existsSync(join(root, "existing", "new")), false);
});

test("预览不激活作者的 HTML、脚本或外链资源", () => {
	const { html } = preview(
		'## 标题\n\n<img onerror="fail()" src="https://example.org/img.png"><script>alert(1)</script>\n\n[点击](javascript:alert(1))',
	);
	assert.match(html, /<h2>标题<\/h2>/);
	assert.doesNotMatch(html, /<script|onerror|javascript:|\ssrc=|href=/i);
});

test("拒绝目录链接和 Windows 特殊文件名", (t) => {
	const { root, put } = fixture(t);
	put("existing/value", "original");
	symlinkSync(
		join(root, "existing"),
		join(root, "link"),
		process.platform === "win32" ? "junction" : "dir",
	);
	for (const value of [
		"link",
		"..",
		"aux.txt",
		"a.",
		"file:stream",
		"/absolute",
		"abc/def",
	]) {
		assert.throws(() => safe(root, value, "value"));
	}
});

test("静态番剧与友链只改选中字段，禁止代码求值和越界进度", (t) => {
	const { root, put } = fixture(t);
	const file = put(
		"src/data/anime.ts",
		'const localAnimeList = [{ title: "春天", status: "watching", rating: 8.0, progress: 1, totalEpisodes: 3 }];\n// 原注释',
	);
	const before = listTable(root, "anime");
	const input = { kind: "anime", version: before.version, index: 0 };
	assert.throws(() => saveItem(root, { ...input, data: { progress: 4 } }));
	const next = saveItem(root, { ...input, data: { progress: 2 } });
	assert.equal(next.items[0].progress, 2);
	assert.match(readFileSync(file, "utf8"), /rating: 8\.0, progress: 2/);
	assert.match(readFileSync(file, "utf8"), /原注释/);
	assert.throws(
		() => saveItem(root, { ...input, data: { progress: 1 } }),
		/重新加载/,
	);
	put("src/data/friends.ts", "export const friendsData = [];");
	const friend = {
		kind: "friends",
		index: null,
		version: listTable(root, "friends").version,
	};
	assert.throws(() =>
		saveItem(root, {
			...friend,
			data: { title: "新朋友", siteurl: "javascript:void(0)" },
		}),
	);
	const saved = saveItem(root, {
		...friend,
		data: { title: "新朋友", siteurl: "https://example.org/" },
	});
	assert.equal(saved.items[0].id, 1);
	put("src/data/diary.ts", "const diaryData = [getItem()];");
	assert.throws(() => listTable(root, "diary"), /非静态/);
});
