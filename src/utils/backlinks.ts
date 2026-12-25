import { parse } from "node-html-parser";

interface Source {
	url: string;
	paths: string[];
	title: string;
	html: string;
}
export interface Backlink {
	title: string;
	url: string;
	excerpt: string;
}

function pathKey(value: string, site: URL) {
	try {
		const url = new URL(value, site);
		if (url.origin !== site.origin) return;
		return decodeURI(url.pathname).replace(/\/+$/, "").normalize("NFC");
	} catch {
		return;
	}
}

// The caller supplies public pages only. Extract references once at build time,
// never scan the reader's DOM or send the complete graph to a browser.
export function buildBacklinks(sources: Source[], site: URL) {
	const aliases = new Map<string, string>();
	const incoming = new Map<string, Backlink[]>();
	for (const source of sources) {
		for (const path of [source.url, ...source.paths]) {
			const key = pathKey(path, site);
			if (key) aliases.set(key, source.url);
		}
	}
	for (const source of sources) {
		if (!source.html.includes("data-content-link-kind=")) continue;
		const page = parse(source.html);
		const visited = new Set<string>();
		const base = new URL(source.url, site);
		for (const a of page.querySelectorAll('a[data-content-link-kind="internal"][href]')) {
			const key = pathKey(a.getAttribute("href")!, base);
			const dest = key && aliases.get(key);
			if (!dest || dest === source.url || visited.has(dest) || a.closest("pre,code")) continue;
			visited.add(dest);
			const paragraph = a.closest("p,li,blockquote,td") ?? a;
			const snippet = paragraph.clone() as typeof paragraph;
			for (const noise of snippet.querySelectorAll("script,style,button,svg,pre,code,.katex,.anchor"))
				noise.remove();
			const text = snippet.text.replace(/\s+/g, " ").trim();
			const offset = Math.max(0, text.indexOf(a.text.trim()) - 40);
			const excerpt =
				(offset ? "…" : "") + text.slice(offset, offset + 112) + (text.length > offset + 112 ? "…" : "");
			const url = source.url + (a.id ? "#" + encodeURIComponent(a.id) : "");
			if (!incoming.has(dest)) incoming.set(dest, []);
			incoming.get(dest)!.push({ title: source.title, url, excerpt });
		}
	}
	return incoming;
}
