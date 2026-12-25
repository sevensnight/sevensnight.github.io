import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import matter from "gray-matter";
import { marked } from "marked";
import sanitize from "sanitize-html";
import { seriesFor } from "../../src/utils/post-series.ts";
import { address, commitFiles, day, ensure, photos, revision, safe, slug, tags, text, thumbnail } from "./files.mjs";

const postsDir = ["src", "content", "posts"];
const protectedName = /^mt19937(?:\.mdx?)?$/i;
const reserved = /^(?:\d+|about|admin|albums|anime|api|archive|assets|bangumi|devices|diary|friends|images|links|music|pagefind|posts|projects|skills|timeline|mt19937)$/i;
const fields = {
	title: "", published: "", updated: "", description: "", image: "", category: "", tags: [],
	draft: false, pinned: false, comment: true, series: "", seriesOrder: null, permalink: "",
};

function parsePost(raw) {
	const match = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/.exec(raw);
	ensure(match && match[2].length <= 65536, "无法识别文章信息");
	// Use the YAML parser directly. Never dispatch an executable frontmatter engine.
	const data = matter.engines.yaml.parse(match[2]);
	ensure(data && typeof data === "object", "文章信息格式无效");
	if (data.encrypted || Object.keys(data).some(key => /password|secret|token/i.test(key))) return null;
	const form = {};
	for (const [name, fallback] of Object.entries(fields)) {
		const value = data[name] ?? fallback;
		form[name] = value instanceof Date ? value.toISOString().slice(0, 10) : value;
	}
	// Show the same effective series as the public site. Unchanged defaults
	// are not copied into the author's frontmatter during unrelated edits.
	const series = seriesFor({ data: { ...data, draft: false } });
	if (series) {
		form.series = series.name;
		if (Number.isFinite(series.order)) form.seriesOrder = series.order;
	}
	return {
		lookup: { slug:data.slug, alias:data.alias, hideHomeContent:!!data.hideHomeContent },
		version: revision(raw), data: form, body: raw.slice(match[0].length),
		header: match[2], start: match[1], end: match[3], newline: match[1].endsWith("\r\n") ? "\r\n" : "\n",
	};
}

function source(root, id) {
	ensure(typeof id === "string" && /\.md$/i.test(id) && !id.split("/").some(part => protectedName.test(part)), "文章不可编辑");
	const path = safe(root, ...postsDir, ...id.split("/"));
	ensure(existsSync(path) && statSync(path).size <= 4_194_304, "文章不存在或过大", 404);
	return parsePost(readFileSync(path, "utf8"));
}

export function publicPostBody(raw) {
	const post = parsePost(raw);
	return post && !post.data.draft ? post.body : null;
}

export function listPosts(root, issues = []) {
	const result = [];
	function visit(parts) {
		const dir = safe(root, ...postsDir, ...parts);
		if (!existsSync(dir)) return;
		for (const item of readdirSync(dir, { withFileTypes: true })) {
			if (item.name.startsWith(".") || protectedName.test(item.name) || item.isSymbolicLink()) continue;
			const child = [...parts, item.name];
			if (item.isDirectory()) visit(child);
			else if (item.isFile() && /\.md$/i.test(item.name)) {
				try {
					const id = child.join("/");
					const post = source(root, id);
					if (!post) continue;
					const { title, category, tags, draft, published, permalink, series, pinned, image } = post.data;
					result.push({ id, title, category, tags, draft, published, permalink, series, pinned, image });
				} catch {
					issues.push("有文章的格式或大小超出编辑器支持范围，请用源码编辑器检查");
				}
			}
		}
	}
	visit([]);
	return result.sort((a, b) => String(b.published).localeCompare(String(a.published)));
}

export function getPost(root, id) {
	const post = source(root, id);
	ensure(post, "文章不可编辑", 404);
	return { id, data: post.data, body: post.body, version: post.version };
}

export function articleSource(root,id) {
	const post = getFullPost(root,id);
	const raw = post.start + post.header + post.end + post.body;
	return { raw,version:post.version,post:{id,...post} };
}

async function titleUpdates(root,id) {
	const { references,articleReferences } = await import("./references.mjs");
	const sources = new Map();
	for (const item of listPosts(root)) {
		const doc = articleSource(root,item.id);
		doc.links = references(doc.post,doc.raw);
		sources.set("src/content/posts/" + item.id,doc);
	}
	const { changes } = articleReferences(sources,id);
	return { changes,stamp:revision(JSON.stringify(changes)) };
}

export async function linkedTitles(root,id) {
	getFullPost(root,id);
	const {changes,stamp} = await titleUpdates(root,id);
	return { titles:changes.map(change => change.title),stamp };
}

function imageLocation(value) {
	const path = text(value, 1500);
	if (!path || path.startsWith("/") || /^https?:/i.test(path)) return address(path, true);
	ensure(!/[\\?#:]/.test(path) && !path.split("/").includes(".."), "请使用文章目录内的图片");
	return path;
}

function validate(values, previous) {
	const result = {
		title: text(values.title, 240, true),
		published: day(values.published),
		updated: values.updated ? day(values.updated) : "",
		description: text(values.description, 3000),
		category: text(values.category, 100),
		tags: tags(values.tags),
		image: imageLocation(values.image),
		series: text(values.series, 100),
		seriesOrder: values.series ? values.seriesOrder ?? null : null,
	};
	for (const key of ["draft", "pinned", "comment"]) {
		ensure(typeof values[key] === "boolean", "文章开关格式无效");
		result[key] = values[key];
	}
	ensure(result.seriesOrder === null || (result.series && Number.isSafeInteger(result.seriesOrder) && result.seriesOrder > 0), "请填写系列名和正整数顺序");
	ensure(!result.updated || result.updated >= result.published, "更新日期不能早于发布日期");
	result.permalink = previous ? previous.data.permalink : slug(values.permalink);
	return result;
}

// Patch only edited top-level YAML fields. Preserve unknown options, dates
// with time zones, comments on untouched keys, and the file's line endings.
function serialize(previous, data, body) {
	const newline = previous?.newline ?? "\n";
	let header = previous?.header ?? "";
	for (const [key, value] of Object.entries(data)) {
		const before = previous ? previous.data[key] : fields[key];
		const changedSeries = key === "seriesOrder" && previous && previous.data.series !== data.series;
		if (!changedSeries && JSON.stringify(value) === JSON.stringify(before) && (previous || key !== "draft")) continue;
		const line = value === null || (key === "updated" && !value) ? "" :
			key + ": " + (key === "published" || key === "updated" ? value : JSON.stringify(value));
		const pattern = new RegExp("^" + key + ":[^\\r\\n]*(?:\\r?\\n(?:[ \\t]+|- )[^\\r\\n]*)*", "m");
		if (pattern.test(header)) header = header.replace(pattern, () => line);
		else if (line) header += (header ? newline : "") + line;
	}
	const raw = (previous?.start ?? "---" + newline) + header + (previous?.end ?? newline + "---" + newline) +
		body.replace(/\r?\n/g, newline);
	const verified = parsePost(raw);
	ensure(verified && Object.keys(data).every(key => JSON.stringify(verified.data[key]) === JSON.stringify(data[key])),
		"文章信息无法安全地写回，原文件未变动");
	return raw;
}

export async function savePost(root, input) {
	const previous = input.id ? getFullPost(root, input.id) : undefined;
	ensure(!previous || previous.version === input.version, "文章已在其他地方修改，请重新加载", 409);
	ensure(input.data && typeof input.data === "object" && typeof input.body === "string" &&
		!input.body.includes("\0") && Buffer.byteLength(input.body) < 4_000_000, "正文格式无效或超过大小限制");
	const data = validate({ ...fields, draft: true, ...previous?.data, ...input.data }, previous);
	ensure(data.draft || input.body.trim(), "非草稿文章必须有正文");
	const id = previous ? input.id : data.permalink + "/" + data.permalink + ".md";
	const parts = id.split("/");
	const path = safe(root, ...postsDir, ...parts);
	if (!previous) {
		const key = data.permalink.toLowerCase();
		ensure(!reserved.test(key) && !existsSync(safe(root, ...postsDir, data.permalink)) &&
			!existsSync(safe(root, "src", "pages", data.permalink + ".astro")) &&
			!listPosts(root).some(post => post.permalink?.toLowerCase() === key), "该标识或站内路径已被占用", 409);
	}
	const raw = serialize(previous, data, input.body);
	const uploads = await photos(input.uploads);
	const changes = [];
	for (const [name, buffer] of uploads) {
		const src = "./images/" + name;
		ensure(data.image === src || input.body.includes(src), "有图片未插入文章");
		const image = safe(root, ...postsDir, ...parts.slice(0, -1), "images", name);
		// A recovered revision may include an upload already saved with the article.
		if (existsSync(image) && revision(readFileSync(image)) === revision(buffer)) continue;
		changes.push({ path: image, version: null, data: buffer });
	}
	if (previous && data.title !== previous.data.title) {
		const links = await titleUpdates(root,id);
		if (links.changes.length) {
			ensure(input.linkStamp === links.stamp,"引用文章已变动，请重新核对后保存",409);
			for (const change of links.changes) changes.push({...change,path:safe(root,...change.path.split("/"))});
		}
	}
	// Re-check after decoding the uploads, before the synchronous write.
	ensure(safe(root, ...postsDir, ...parts) === path, "文章路径发生变化");
	commitFiles([...changes, { path, version: previous?.version ?? null, data: raw }]);
	return getPost(root, id);
}

function getFullPost(root, id) {
	const existing = source(root, id);
	ensure(existing, "文章不可编辑", 404);
	return existing;
}

function localImage(root, id, src) {
	const relative = decodeURIComponent(src).replace(/^\.\//, "");
	if (relative.startsWith("/images/") || relative.startsWith("/assets/")) {
		return safe(root, "public", ...relative.slice(1).split("/"));
	}
	ensure(id, "请先选择文章");
	getFullPost(root, id);
	return safe(root, ...postsDir, ...id.split("/").slice(0, -1), ...relative.split("/"));
}

export function postThumbnail(root, { id, src, size }) {
	return thumbnail(localImage(root, id, src), size);
}

export function preview(body) {
	ensure(typeof body === "string" && Buffer.byteLength(body) < 4_000_000, "正文过大");
	// Preview only basic Markdown. Links cannot navigate the editor and no
	// external resources can run or receive a request from this rendering.
	const html = sanitize(marked.parse(body, { async: false }), {
		allowedTags: ["p", "br", "hr", "pre", "code", "strong", "em", "del", "s", "blockquote", "ul", "ol", "li",
			"h1", "h2", "h3", "h4", "h5", "h6", "table", "tbody", "thead", "tr", "th", "td", "a", "img"],
		allowedAttributes: { img: ["data-image", "alt"] },
		transformTags: {
			img: (_, attrs) => ({ tagName: "img", attribs: { "data-image": attrs.src ?? "", alt: attrs.alt ?? "图片" } }),
		},
	});
	return { html };
}

export function postIssues(root) {
	const issues = [];
	const all = listPosts(root, issues);
	const routes = new Set(["/", "/archive/", "/anime/", "/albums/", "/friends/", "/about/", "/diary/", "/projects/", "/skills/", "/devices/", "/timeline/"]);
	for (const post of all) {
		if (post.draft) continue;
		if (post.permalink) {
			const path = "/" + post.permalink.replace(/^\/|\/$/g, "") + "/";
			if (routes.has(path)) issues.push(post.title + " · 文章地址重复");
			routes.add(path);
		}
		routes.add("/posts/" + post.id.replace(/\.md$/i, "") + "/");
	}
	for (const { id, title, draft } of all) {
		const { data, body } = getFullPost(root, id);
		const warn = message => issues.push(title + " · " + message);
		if (draft) continue;
		if (!data.title || !data.published || !body.trim()) warn("缺少标题、发布日期或正文");
		if (/(?:^|\n)(?:POST_(?:PASSWORD|SOURCE_KEY)_\w+|password)\s*[:=]\s*\S+/i.test(body)) warn("疑似包含凭据，请复核");
		const check = (url, image) => {
			if (!url || /^(?:#|https?:|\/\/|mailto:|tel:|data:)/i.test(url)) return;
			try {
				const path = decodeURIComponent(url.split(/[?#]/)[0]);
				if (!path) return;
				if (!image && path.startsWith("/") && (routes.has(path.replace(/\/?$/, "/")) || path === "/")) return;
				const target = path.startsWith("/") ? safe(root, "public", ...path.slice(1).split("/")) : localImage(root, id, url);
				if (existsSync(target)) return;
			} catch { /* report invalid or escaping paths like a missing asset */ }
			warn((image ? "图片不存在 " : "请核对站内链接 ") + url.split(/[?#]/)[0].slice(0, 140));
		};
		check(data.image, true);
		marked.walkTokens(marked.lexer(body), token => {
			if (token.type === "image" || token.type === "link") check(token.href, token.type === "image");
		});
	}
	return { issues: [...new Set(issues)], count: all.length, drafts: all.filter(item => item.draft).length };
}
