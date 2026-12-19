import { readFile } from "node:fs/promises";
import { join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { glob } from "glob";
import matter from "gray-matter";
import { parse } from "node-html-parser";
import { isIndexable, routePath } from "./publication.mjs";

function references(document, visit) {
	for (const node of document.querySelectorAll(
		"a[href], area[href], link[href]",
	)) {
		visit(node.getAttribute("href"));
	}
	for (const node of document.querySelectorAll(
		"img, source, script, audio, video, track, iframe, input[src]",
	)) {
		visit(node.getAttribute("src"));
		visit(node.getAttribute("poster"));
		const set = node.getAttribute("srcset");
		if (set && !set.includes("data:")) {
			for (const entry of set.split(",")) visit(entry.trim().split(/\s+/)[0]);
		}
	}
	for (const node of document.querySelectorAll(
		'meta[property="og:image"], meta[name="twitter:image"]',
	)) {
		visit(node.getAttribute("content"));
	}
}

// Resolve using browser URL rules, then look up exact names (even on Windows).
// Never contact remote sites or print query strings, article text or passwords.
export async function checkSite(root = "dist", posts = "src/content/posts") {
	const files = new Set(
		await glob("**/*", { cwd: root, nodir: true, posix: true, dot: true }),
	);
	const home = parse(await readFile(join(root, "index.html"), "utf8"));
	const canonical = home
		.querySelector('link[rel="canonical"]')
		?.getAttribute("href");
	if (!canonical) throw new Error("首页缺少 canonical URL");
	const base = new URL(canonical);
	const errors = new Set();
	const pages = new Map();
	const fragments = [];
	const indexable = new Set();
	const articles = new Set();
	let total = 0;

	function check(raw, file) {
		if (!raw || raw === "#" || /^(?:data|blob|mailto|tel):/i.test(raw)) return;
		try {
			const url = new URL(raw, new URL(file, base));
			if (url.origin !== base.origin) return;
			const path = decodeURIComponent(url.pathname).normalize("NFC");
			if (!path.startsWith(decodeURIComponent(base.pathname)))
				throw new Error();
			let target = path.slice(decodeURIComponent(base.pathname).length);
			if (!files.has(target)) target = posix.join(target, "index.html");
			total++;
			if (!files.has(target)) errors.add(file + " → 缺少 " + path);
			else if (url.hash && target.endsWith(".html")) {
				const id = decodeURIComponent(url.hash.slice(1).split(":~:")[0]);
				if (id && id.toLowerCase() !== "top")
					fragments.push({ file, target, id });
			}
		} catch {
			errors.add(file + " → 无效的站内地址");
		}
	}

	for (const file of files) {
		if (!file.endsWith(".html")) continue;
		const html = await readFile(join(root, file), "utf8");
		const doc = parse(html);
		const path = routePath(new URL(file.replace(/index\.html$/, ""), base));
		pages.set(
			file,
			new Set(
				doc
					.querySelectorAll("[id], a[name]")
					.map((node) => node.getAttribute("id") ?? node.getAttribute("name")),
			),
		);
		references(doc, (url) => check(url, file));
		if (file.endsWith("index.html") && isIndexable(html, path))
			indexable.add(path);
		const entry = doc.querySelector("[data-article-url]");
		if (!entry) continue;
		const article = entry.getAttribute("data-article-url");
		const href = doc
			.querySelector('link[rel="canonical"]')
			?.getAttribute("href");
		if (!href || href !== new URL(article, base).href)
			errors.add(file + " → 文章 canonical 不匹配");
		if (path === routePath(new URL(article, base))) articles.add(path);
		if (entry.hasAttribute("data-draft")) errors.add(file + " → 检测到草稿");
		if (!doc.querySelector("link[data-reader-styles]"))
			errors.add(file + " → 缺少阅读工具样式");
		const content = entry.querySelector(".markdown-content");
		if (content?.querySelector(".expressive-code, .rehype-code-group") && !entry.querySelector("link[data-code-styles]"))
			errors.add(file + " → 缺少代码工具样式");
		if (content?.querySelector(".table-wrapper > table") &&
			(!entry.querySelector("template[data-table-tools]") || !entry.querySelector("link[data-table-styles]")))
			errors.add(file + " → 缺少宽表格查看器或对应样式");
		if (entry.hasAttribute("data-encrypted")) {
			if (!/\bnoindex\b/i.test(
				doc.querySelector('meta[name="robots"]')?.getAttribute("content") ?? "",
			)) errors.add(file + " → 加密文章缺少 noindex");
			if (!entry.querySelector("#password-protection")?.getAttribute("data-post-payload") ||
				!entry.querySelector("#decrypted-content") || entry.querySelector(".custom-md")) {
				errors.add(file + " → 加密文章未锁定");
			}
		}
	}
	for (const { file, target, id } of fragments) {
		if (!pages.get(target)?.has(id))
			errors.add(file + " → 缺少锚点 " + target + "#" + id);
	}

	const listed = new Set();
	for (const file of files) {
		if (!/^sitemap-\d+\.xml$/.test(file)) continue;
		const xml = parse(await readFile(join(root, file), "utf8"));
		for (const loc of xml.querySelectorAll("url loc")) {
			const url = new URL(loc.text);
			const path = routePath(url);
			if (
				url.origin !== base.origin ||
				!indexable.has(path) ||
				listed.has(path)
			) {
				errors.add(file + " → 无效或重复的收录地址 " + path);
			}
			listed.add(path);
		}
	}
	for (const path of indexable)
		if (!listed.has(path)) errors.add("站点地图缺少 " + path);

	const sources = new Set(
		await glob("**/*", { cwd: posts, nodir: true, posix: true }),
	);
	let expected = 0;
	for (const file of sources) {
		if (!/\.mdx?$/.test(file)) continue;
		const { data } = matter(await readFile(join(posts, file), "utf8"));
		if (data.draft) continue;
		expected++;
		const image = data.image?.trim();
		if (!image || image === "api" || /^(?:(?:https?:)?\/\/|data:)/i.test(image))
			continue;
		if (image.startsWith("/")) check(image, file);
		else if (!sources.has(posix.join(posix.dirname(file), image))) {
			errors.add(file + " → 缺少封面 " + image);
		}
	}
	if (expected !== articles.size)
		errors.add("文章数不匹配，源文件 " + expected + "，生成 " + articles.size);
	return {
		total,
		pages: pages.size,
		articles: articles.size,
		listed: listed.size,
		errors: [...errors].sort(),
	};
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	const result = await checkSite();
	console.log(
		"[check-site] " +
			result.pages +
			" 页，" +
			result.articles +
			" 篇文章，" +
			result.listed +
			" 个收录地址，" +
			result.total +
			" 处站内引用",
	);
	if (result.errors.length) {
		console.error(result.errors.join("\n"));
		process.exitCode = 1;
	}
}
