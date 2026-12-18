import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { checkSite } from "../scripts/check-site.mjs";
import { isIndexable, omitDuplicateBanners } from "../scripts/publication.mjs";
import { dataSaver } from "../src/scripts/motion.ts";

async function fixture(t) {
	const dir = await mkdtemp(join(tmpdir(), "blog-test-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	return dir;
}

test("站点地图仅收录主地址，跳过重复入口、重定向和禁止收录的文章", () => {
	const page = (meta) =>
		'<html><head><link rel="canonical" href="https://blog.test/文章/">' +
		meta +
		"</head></html>";
	assert.ok(isIndexable(page(""), "/文章/"));
	assert.ok(!isIndexable(page(""), "/posts/文章/"));
	assert.ok(
		!isIndexable(
			page('<meta name="robots" content="noindex, follow">'),
			"/文章/",
		),
	);
	assert.ok(
		!isIndexable(
			page('<meta http-equiv="refresh" content="0;url=/404.html">'),
			"/文章/",
		),
	);
});

test("发布检查覆盖大小写、锚点、附件、图片、未发布的封面和草稿", async (t) => {
	const dir = await fixture(t);
	const posts = join(dir, "posts");
	await mkdir(posts);
	const head =
		'<html><head><link rel="canonical" href="https://blog.test/"></head>';
	await writeFile(
		join(dir, "sitemap-0.xml"),
		"<urlset><url><loc>https://blog.test/</loc></url></urlset>",
	);
	await writeFile(join(dir, "test.png"), "image");
	await writeFile(
		join(dir, "index.html"),
		head +
			'<body><a href="#%E5%9B%BE"></a><img id="图" src="test.png"><a href="https://external.test/"></a></body></html>',
	);
	const clean = await checkSite(dir, posts);
	assert.deepEqual(clean.errors, []);
	await writeFile(
		join(dir, "index.html"),
		head +
			'<body data-article-url="/" data-draft="true"><img src="Test.png"><a href="file.csv"></a><a href="#标题"></a></body></html>',
	);
	await writeFile(join(posts, "new.md"), "---\nimage: ./cover.png\n---");
	const failed = await checkSite(dir, posts);
	for (const text of ["标题", "Test.png", "file.csv", "封面", "草稿"]) {
		assert.ok(
			failed.errors.some((s) => s.includes(text)),
			text,
		);
	}
});

test("只移除与原图字节相同且未被引用的 Astro 横幅", async (t) => {
	const dir = await fixture(t);
	await mkdir(join(dir, "assets/desktop-banner"), { recursive: true });
	await mkdir(join(dir, "_astro"));
	await writeFile(join(dir, "assets/desktop-banner/a.webp"), "abc");
	for (const name of ["dupe", "used", "different"]) {
		await writeFile(
			join(dir, "_astro", name + ".12345678.webp"),
			name === "different" ? "xyz" : "abc",
		);
	}
	await writeFile(
		join(dir, "index.html"),
		'<img src="/_astro/used.12345678.webp">',
	);
	await omitDuplicateBanners({
		dir: pathToFileURL(dir),
		logger: { info() {} },
	});
	assert.deepEqual((await readdir(join(dir, "_astro"))).sort(), [
		"different.12345678.webp",
		"used.12345678.webp",
	]);
});

test("省流策略识别弱网、系统偏好和浏览器信号", () => {
	for (const effectiveType of ["slow-2g", "2g", "3g"])
		assert.ok(dataSaver({ effectiveType }, false));
	assert.equal(dataSaver({ saveData: true, effectiveType: "4g" }, false), true);
	assert.equal(dataSaver({}, true), true);
	assert.equal(dataSaver({ effectiveType: "4g" }, false), false);
});
