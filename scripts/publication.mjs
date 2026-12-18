import { createHash } from "node:crypto";
import { readFile, stat, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { glob } from "glob";
import { parse } from "node-html-parser";

export function routePath(url) {
	return decodeURI(new URL(url).pathname).normalize("NFC");
}

// Read the actual pages rather than guessing whether a /posts/ route is an alias.
// Disabled pages build to a short redirect, not an indexable HTML document.
export function isIndexable(html, path) {
	const end = html.indexOf("</head>");
	if (end < 0 || !html.includes("<html")) return false;
	const head = parse(html.slice(0, end));
	if (head.querySelector('meta[http-equiv="refresh"]')) return false;
	const robots = head
		.querySelector('meta[name="robots"]')
		?.getAttribute("content");
	if (/\b(?:noindex|none)\b/i.test(robots ?? "")) return false;
	const canonical = head
		.querySelector('link[rel="canonical"]')
		?.getAttribute("href");
	return !canonical || routePath(canonical) === path;
}

export function publishedPages() {
	const routes = new Set();
	return {
		collect: async ({ dir, logger }) => {
			routes.clear();
			const root = fileURLToPath(dir);
			for (const file of await glob("**/index.html", {
				cwd: root,
				posix: true,
			})) {
				const path = "/" + file.slice(0, -"index.html".length).normalize("NFC");
				const html = await readFile(join(root, file), "utf8");
				if (isIndexable(html, path)) routes.add(path);
			}
			logger.info(`Found ${routes.size} indexable pages`);
		},
		filter: (url) => routes.has(routePath(url)),
	};
}

async function checksum(path) {
	return createHash("sha256")
		.update(await readFile(path))
		.digest("hex");
}

// Only discard Astro-generated originals when a byte-identical public file
// survives and no emitted URL refers to that particular hashed name.
export async function omitDuplicateBanners({ dir, logger }) {
	const root = fileURLToPath(dir);
	const originals = await glob(
		"assets/{desktop,mobile}-banner/*.{webp,jpg,jpeg,png}",
		{ cwd: root },
	);
	const candidates = new Map();
	for (const file of originals) {
		const absolute = join(root, file);
		const bytes = (await stat(absolute)).size;
		if (!candidates.has(bytes)) candidates.set(bytes, new Set());
		candidates.get(bytes).add(await checksum(absolute));
	}
	const redundant = new Map();
	for (const file of await glob("_astro/*.{webp,jpg,jpeg,png}", {
		cwd: root,
	})) {
		const name = basename(file);
		if (!/^[\w.-]+\.[\w-]{8}\.(webp|jpe?g|png)$/i.test(name)) continue;
		const absolute = join(root, file);
		const size = (await stat(absolute)).size;
		if (candidates.get(size)?.has(await checksum(absolute)))
			redundant.set(name, size);
	}
	if (!redundant.size) return;
	for (const file of await glob(
		"**/*.{html,xml,txt,js,mjs,css,svg,json,webmanifest}",
		{ cwd: root },
	)) {
		const content = await readFile(join(root, file), "utf8");
		for (const name of redundant.keys()) {
			if (content.includes(name)) redundant.delete(name);
		}
	}
	let bytes = 0;
	for (const [name, size] of redundant) {
		await unlink(join(root, "_astro", name));
		bytes += size;
	}
	logger.info(
		`Skipped ${redundant.size} duplicate banner originals (${bytes} bytes)`,
	);
}
