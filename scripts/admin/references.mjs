import { fromMarkdown } from "mdast-util-from-markdown";
import { visit } from "unist-util-visit";
import { resolveMeta } from "../../src/plugins/remark-wiki-link.mjs";
import { siteConfig } from "../../src/config/siteConfig.ts";

// Find only Markdown destinations, not identical examples inside code fences.
// Keep source offsets to preserve YAML, comments, line endings and link titles.
export function references(post, raw) {
	const links = [];
	const offset = raw.length - post.body.length;
	const header = raw.slice(0, offset);
	if (post.data.image) {
		const row = /^image:[ \t]*(.*)$/m.exec(header);
		const at = row?.[0].indexOf(post.data.image) ?? -1;
		links.push({ url: post.data.image, type: "封面", start: at < 0 ? -1 : row.index + at });
	}
	const tree = fromMarkdown(post.body);
	visit(tree, (node, _, parent) => {
		const start = node.position?.start.offset;
		if (start == null) return;
		const source = post.body.slice(start, node.position.end.offset);
		if (["link", "image", "definition"].includes(node.type) && node.url) {
			const marker = node.type === "definition" ? source.indexOf(":") : source.lastIndexOf("](");
			const at = source.indexOf(node.url, Math.max(0, marker));
			links.push({
				url: node.url,
				type: node.type === "image" ? "图片" : "链接",
				start: at === -1 ? -1 : offset + start + at,
			});
		} else if (node.type === "html") {
			for (const match of source.matchAll(
				/<(?:img|a|source)\b[^>]*?\s(?:src|href)\s*=\s*(["'])([^"']+)\1/gi,
			)) {
				links.push({
					url: match[2],
					type: "HTML",
					start: offset + start + match.index + match[0].lastIndexOf(match[2]),
				});
			}
		} else if (node.type === "text" && parent?.type !== "link" && parent?.type !== "linkReference") {
			for (const match of source.matchAll(/(?<!\\)!?\[\[([^[\]\n|#]+)(?:[#|][^[\]\n]*)?\]\]/g)) {
				const url = match[1].trim();
				if (url)
					links.push({ url, type: "双链", start: offset + start + match.index + match[0].indexOf(url) });
			}
		}
	});
	for (const link of links) link.line = link.start < 0 ? 0 : raw.slice(0, link.start).split("\n").length;
	return links;
}

export function replaceAt(source, replacements) {
	let boundary = source.length;
	for (const { start, url, value } of replacements.sort((a, b) => b.start - a.start)) {
		if (start < 0 || start + url.length > boundary || source.slice(start, start + url.length) !== url)
			throw new Error("引用位置有冲突，请重新扫描");
		source = source.slice(0, start) + value + source.slice(start + url.length);
		boundary = start;
	}
	return source;
}

export function articleReferences(sources, changedId) {
	const metas = [...sources].map(([path, doc]) => ({
		path,
		doc,
		data: { ...doc.post.data, ...doc.post.lookup },
		contentPath: doc.post.id.replace(/\.md$/i, ""),
	}));
	const origin = new URL(siteConfig.siteURL);
	function normal(url, base) {
		try {
			const link = new URL(url, base);
			if (link.origin === origin.origin) return decodeURI(link.pathname).replace(/\/+$/, "");
		} catch {
			/* skip invalid URLs */
		}
	}
	const aliases = new Map();
	const visible = meta => meta && !meta.data.draft && !meta.data.hideHomeContent;
	for (const meta of metas) {
		const { permalink, alias, slug } = meta.data;
		for (const url of [
			permalink && "/" + permalink,
			alias && "/posts/" + alias,
			"/posts/" + (slug || meta.contentPath.replace(/\/index$/i, "")),
		])
			if (url) aliases.set(normal(url, origin), meta);
	}
	const cited = new Set(),
		connected = new Set(),
		changes = [];
	const missing = [];
	for (const referrer of metas) {
		const { doc, path } = referrer;
		const edits = [];
		const base = new URL(
			"/" + (referrer.data.permalink || "posts/" + referrer.contentPath).replace(/^\/+|\/+$/g, "") + "/",
			origin,
		);
		for (const link of doc.links) {
			const wiki = link.type === "双链";
			const url = link.url
				.replace(/^\.?\/(?:posts\/)?/, "")
				.replace(/\/+$/, "")
				.replace(/\.mdx?$/i, "");
			const target = wiki ? resolveMeta(metas, url) : aliases.get(normal(link.url, base));
			if (wiki && !target && visible(referrer))
				missing.push(referrer.data.title + " · 第 " + link.line + " 行");
			if (!target || referrer === target) continue;
			if (visible(referrer) && visible(target)) {
				cited.add(target);
				connected.add(target);
				connected.add(referrer);
			}
			if (
				!changedId ||
				!wiki ||
				target.doc.post.id !== changedId ||
				link.url !== target.data.title ||
				url === target.contentPath
			)
				continue;
			if (resolveMeta(metas, target.contentPath) !== target || /[#[\]|\r\n]/.test(target.contentPath))
				continue;
			edits.push({ ...link, value: target.contentPath });
		}
		if (edits.length)
			changes.push({
				path,
				version: doc.version,
				data: replaceAt(doc.raw, edits),
				title: referrer.data.title,
			});
	}
	const orphan = metas.filter(item => visible(item) && !connected.has(item)).map(item => item.data.title);
	const unreferenced = metas
		.filter(item => visible(item) && connected.has(item) && !cited.has(item))
		.map(item => item.data.title);
	return { orphan, unreferenced, missing, changes };
}
