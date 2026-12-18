import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Font, woff2, woff2tottf } from "fonteditor-core";
import { glob } from "glob";
import { parse } from "node-html-parser";

// Only replace the standalone style emitted by <Font cssVariable="--font-cjk" />.
// Keep Astro's exact family, weight, display settings and URL prefix.
const CJK_STYLE =
	/<style>\s*(@font-face\s*\{[^{}]+\})\s*(:root\s*\{\s*--font-cjk\s*:[^{}]+\})\s*<\/style>/;
const hash = (input) =>
	createHash("sha256").update(input).digest("hex").slice(0, 16);
const codepoints = (text) => new Set(Array.from(text, (c) => c.codePointAt(0)));

export function pageCharacters(html) {
	const body = parse(html).querySelector("body");
	if (!body) return new Set();
	for (const element of body.querySelectorAll("script,style,svg"))
		element.remove();
	// The initial render only contains the first typewriter line.
	const dynamic = body
		.querySelectorAll("[data-text], [placeholder]")
		.map(
			(el) => el.getAttribute("data-text") ?? el.getAttribute("placeholder"),
		);
	return codepoints(body.text + dynamic.join(""));
}

export function unicodeRanges(sorted) {
	const hex = (n) => n.toString(16).toUpperCase();
	const ranges = [];
	for (let i = 0; i < sorted.length; i++) {
		const start = sorted[i];
		while (sorted[i + 1] === sorted[i] + 1) i++;
		ranges.push(
			`U+${hex(start)}${sorted[i] === start ? "" : `-${hex(sorted[i])}`}`,
		);
	}
	return ranges.join(",");
}

// Each codepoint belongs to exactly one face. Even characters that only appear
// in a future comment, song title or search query can use the original design.
export function partitionFont(cmap, home, labels, pages) {
	const remaining = new Set(Object.keys(cmap).map(Number));
	const chunks = [];
	function take(points, size) {
		const selected = [...points].filter((cp) => remaining.delete(cp));
		for (let start = 0; start < selected.length; start += size) {
			chunks.push(selected.slice(start, start + size).sort((a, b) => a - b));
		}
	}
	// These controls hydrate on every route. Their text isn't in Astro's HTML.
	const controls = Object.entries(labels)
		.filter(([key]) =>
			/^(search|theme|settings|wallpaper|banner|waves|postList|ultrawide|musicPlayer|noData|toc)/.test(
				key,
			),
		)
		.map(([, text]) => text)
		.join("");
	take([...home, ...codepoints(controls)], 512);
	take(codepoints(Object.values(labels).join("")), 320);
	const uses = new Map();
	for (const page of pages) {
		for (const cp of page) uses.set(cp, (uses.get(cp) ?? 0) + 1);
	}
	// Share common article text, then group one-off characters by page.
	take(
		[...uses.keys()].filter((cp) => uses.get(cp) > 1),
		384,
	);
	take(uses.keys(), 256);
	take(remaining, 128);
	return chunks;
}

async function encodeSubset(ttf, subset, cacheFile) {
	try {
		return await readFile(cacheFile);
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
	}
	const font = Font.create(ttf, { type: "ttf", hinting: true, subset });
	const bytes = font.write({ type: "woff2", hinting: true });
	const { cmap } = Font.create(bytes, { type: "woff2" }).get();
	if (subset.some((cp) => !cmap[cp]))
		throw new Error("CJK subset lost a glyph");
	await writeFile(cacheFile, bytes);
	return bytes;
}

export async function subsetCjk({ dir, logger }, labels) {
	const root = fileURLToPath(dir);
	const homePath = join(root, "index.html");
	const home = await readFile(homePath, "utf8");
	const style = home.match(CJK_STYLE);
	const src = style?.[1].match(/url\(["']?([^"')]+\/)([\w-]+\.woff2)["']?\)/);
	if (!style || !src) {
		logger.warn(
			"Unrecognized CJK font declaration. Keeping the full Astro font.",
		);
		return;
	}
	const pages = new Map();
	for (const path of (
		await glob("**/*.html", { cwd: root, absolute: true })
	).sort()) {
		const html = await readFile(path, "utf8");
		if (html.includes(style[0])) pages.set(path, pageCharacters(html));
	}
	const [fontPath] = await glob(`**/${src[2]}`, { cwd: root, absolute: true });
	if (!fontPath) throw new Error(`Missing CJK font ${src[2]}`);
	const output = dirname(fontPath);
	const source = await readFile(fontPath);
	const cache = fileURLToPath(
		new URL(`../node_modules/.astro/cjk/${hash(source)}/`, import.meta.url),
	);
	await mkdir(cache, { recursive: true });
	await woff2.init();
	const ttf = woff2tottf(
		source.buffer.slice(source.byteOffset, source.byteOffset + source.length),
	);
	const { cmap } = Font.create(ttf, { type: "ttf" }).get();
	const chunks = partitionFont(
		cmap,
		pages.get(homePath),
		labels,
		pages.values(),
	);
	const rules = [style[2]];
	let firstUrl;
	let firstSize;
	for (const subset of chunks) {
		const ranges = unicodeRanges(subset);
		const bytes = await encodeSubset(
			ttf,
			subset,
			join(cache, `${hash(ranges)}.woff2`),
		);
		const name = `cjk-${hash(bytes)}.woff2`;
		await writeFile(join(output, name), bytes);
		const url = src[1] + name;
		firstUrl ??= url;
		firstSize ??= bytes.length;
		const face = style[1].replace(src[0], `url("${url}")`);
		rules.push(face.replace(/;?\}$/, `;unicode-range:${ranges}}`));
	}

	// A single cacheable stylesheet keeps thousands of ranges out of every HTML
	// document. All Swup routes see the same family and the same mapping.
	const css = rules.join("\n");
	const name = `cjk-${hash(css)}.css`;
	await writeFile(join(output, name), css);
	const link = `<link rel="stylesheet" href="${src[1]}${name}">`;
	const preload = `<link rel="preload" href="${firstUrl}" as="font" type="font/woff2" crossorigin>`;
	for (const [path, chars] of pages) {
		const html = await readFile(path, "utf8");
		const needsFirst = chunks[0].some((cp) => chars.has(cp));
		await writeFile(
			path,
			html.replace(style[0], needsFirst ? preload + link : link),
		);
	}
	logger.info(
		`CJK: ${chunks.length} subsets, first ${firstSize} bytes (full ${source.length} bytes)`,
	);
}
