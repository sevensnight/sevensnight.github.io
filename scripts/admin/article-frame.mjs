import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { safe } from "./files.mjs";

const katex = dirname(createRequire(import.meta.url).resolve("katex/dist/katex.min.css"));
const read = path => readFileSync(path, "utf8");

// Keep inline SVG masks intact, including quoted paths containing "var(…)".
// All other URLs in the public bundle are outside this local preview.
const cssURL = /url\(\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:\\.|[^"'()\\])*)\s*\)/gi;
function builtCSS(root) {
	try {
		const dir = safe(root, "dist", "_astro");
		const files = readdirSync(dir);
		return ["MainGridLayout", "Markdown", "expressive-code"]
			.map(prefix => {
				const name = files.find(file => file.startsWith(prefix + ".") && /^[\w.-]+\.css$/.test(file));
				return name
					? read(safe(root, "dist", "_astro", name))
							.replace(/@import\s+[^;]+;/gi, "")
							.replace(cssURL, value => (/^url\(\s*["']?data:image\//i.test(value) ? value : "none"))
					: "";
			})
			.join("\n");
	} catch {
		return "";
	} // A clean checkout can preview before the first build.
}

export function articleAsset(root, url, response) {
	if (url === "/article-frame") {
		response.setHeader(
			"Content-Security-Policy",
			"default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
		);
		response.setHeader("Content-Type", "text/html; charset=utf-8");
		return response.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
		<meta name="viewport" content="width=device-width,initial-scale=1">
		<style id="ec"></style><link rel="stylesheet" href="/article-theme.css"><link rel="stylesheet" href="/article-frame.css"></head>
		<body><article class="prose dark:prose-invert prose-base custom-md markdown-content"></article></body></html>`);
	}
	if (url === "/article-theme.css") {
		response.setHeader("Content-Type", "text/css; charset=utf-8");
		return response.end(builtCSS(root));
	}
	if (url === "/article-frame.css") {
		response.setHeader("Content-Type", "text/css; charset=utf-8");
		return response.end(
			[
				read(join(katex, "katex.min.css")),
				read(new URL("../../src/styles/katex.css", import.meta.url)).replace(/^@import .*;/, ""),
				read(new URL("article-frame.css", import.meta.url)),
				read(new URL("../../src/styles/code-notes.css", import.meta.url)),
			].join("\n"),
		);
	}
	response.setHeader("Content-Type", "font/woff2");
	if (/^\/fonts\/KaTeX_[a-zA-Z0-9-]+\.woff2$/.test(url))
		return response.end(readFileSync(join(katex, url.slice(1))));
	if (url === "/article-cjk.woff2")
		return response.end(
			readFileSync(new URL("../../src/assets/fonts/gongfanletaoti.woff2", import.meta.url)),
		);
	response.statusCode = 404;
	response.end();
}
