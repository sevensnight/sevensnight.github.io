import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { glob } from "glob";
import { parse } from "node-html-parser";
import sharp from "sharp";

// Only work with the blog's published, static /images/ files. Keep the
// original URL for downloads, RSS, old links and the full-screen viewer.
export function imagePath(src) {
	try {
		const path = decodeURIComponent(src);
		if (!/^\/images\/[^?#\\:\0]+\.(?:png|jpe?g)$/i.test(path)) return;
		if (path.split("/").includes("..")) return;
		return path.slice(1);
	} catch {
		return;
	}
}

async function variants(root, cache, path) {
	const source = await readFile(join(root, path));
	const image = sharp(source);
	const { width, height, format, pages, orientation } = await image.metadata();
	if (!width || !height || pages > 1 || orientation > 1) return;

	const choices = [];
	if (source.length > 48 * 1024) {
		const options = { quality: 90, smartSubsample: true, lossless: format === "png" };
		const key = createHash("sha256").update(source).update(JSON.stringify(options))
			.update(sharp.versions.vips).digest("hex").slice(0, 16);
		for (const size of [480, 800, 1200, 1600]) {
			if (size >= width) break;
			const name = `post-${key}-${size}.webp`;
			const file = join(cache, name);
			let data;
			try {
				data = await readFile(file);
			} catch (error) {
				if (error.code !== "ENOENT") throw error;
				data = await image.clone().resize(size).webp(options).toBuffer();
				await writeFile(file, data);
			}
			if (data.length >= source.length) break;
			await copyFile(file, join(root, "_astro", name));
			choices.push(`/_astro/${name} ${size}w`);
		}
	}
	return { width, height, choices };
}

export async function preparePostImages({ dir, logger }) {
	const root = fileURLToPath(dir);
	const cache = fileURLToPath(new URL("../node_modules/.astro/post-images/", import.meta.url));
	await mkdir(cache, { recursive: true });
	const seen = new Map();
	await mkdir(join(root, "_astro"), { recursive: true });

	for (const file of await glob("**/*.html", { cwd: root, absolute: true })) {
		const html = await readFile(file, "utf8");
		if (!html.includes('src="/images/') && !html.includes("image-grid__link")) continue;
		const images = parse(html).querySelectorAll(".custom-md img");
		const parts = [];
		let start = 0;
		for (const image of images) {
			const src = image.getAttribute("src");
			// Astro rewrites the image in a generated gallery, but not its parent link.
			// Point that link at the full-size emitted image for JS and native navigation.
			const link = image.closest("a.image-grid__link");
			if (link && src?.startsWith("/_astro/") && image.hasAttribute("data-astro-image")) {
				link.setAttribute("href", src);
				parts.push(html.slice(start, link.range[0]), link.outerHTML);
				start = link.range[1];
				continue;
			}
			const path = src && imagePath(src);
			if (!path || image.hasAttribute("srcset") || image.hasAttribute("data-no-enhance")
				|| image.closest("picture, .image-grid, .card-wiki-link, [data-no-enhance]")) continue;
			if (!seen.has(path)) {
				seen.set(path, await variants(root, cache, path).catch((error) => {
					logger.warn(`Skipping ${path}: ${error.message}`);
				}));
			}
			const info = seen.get(path);
			if (!info) continue;
			const { width, height, choices } = info;
			const style = image.getAttribute("style") || "";
			if (!image.hasAttribute("height") && !style.includes("aspect-ratio")) {
				// A percentage width is intentional in older posts. Don't replace it with pixels.
				image.setAttribute("style", `aspect-ratio: auto ${width}/${height};${style}`);
			}
			if (choices.length) {
				const original = encodeURI(path).replaceAll(",", "%2C");
				image.setAttribute("srcset", [...choices, `/${original} ${width}w`].join(", "));
				if (!image.hasAttribute("sizes")) {
					const auto = image.getAttribute("loading") === "lazy" ? "auto, " : "";
					image.setAttribute("sizes", auto + "(max-width: 960px) 100vw, 960px");
				}
				if (!image.hasAttribute("data-src")) image.setAttribute("data-src", src);
			}
			// Replace only the selected tags. Do not re-serialize the article or inline scripts.
			parts.push(html.slice(start, image.range[0]), image.outerHTML);
			start = image.range[1];
		}
		if (start) await writeFile(file, parts.join("") + html.slice(start));
	}
	logger.info(`Checked ${seen.size} local post images`);
}
