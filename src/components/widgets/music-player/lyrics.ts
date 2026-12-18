export interface LyricLine {
	time: number;
	text: string;
}

// LRC permits more than one timestamp per line. Combine translations at the
// same instant, and apply the global timing offset even if it comes last.
export function parseLyrics(value: string): LyricLine[] {
	const offset =
		Number(value.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] ?? 0) / 1000;
	const lines = new Map<number, Set<string>>();
	for (const raw of value.split(/\r?\n/)) {
		const tags = [
			...raw.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g),
		];
		if (!tags.length) continue;
		const last = tags[tags.length - 1];
		const text = raw.slice((last.index ?? 0) + last[0].length).trim();
		if (!text) continue;
		for (const [, minutes, seconds, fraction] of tags) {
			if (+seconds >= 60) continue;
			const time = Math.max(
				0,
				+minutes * 60 + +seconds + Number("0." + (fraction ?? 0)) - offset,
			);
			const entry = lines.get(time) ?? new Set<string>();
			entry.add(text);
			lines.set(time, entry);
		}
	}
	return Array.from(lines, ([time, parts]) => ({
		time,
		text: [...parts].join("\n"),
	})).sort((a, b) => a.time - b.time);
}

export function activeLine(lines: LyricLine[], seconds: number) {
	let low = 0;
	let high = lines.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		if (lines[mid].time <= seconds) low = mid + 1;
		else high = mid;
	}
	return low - 1;
}

const cache = new Map<string, LyricLine[]>();
export async function getLyrics(source: string, signal: AbortSignal) {
	if (!source) return [];
	const cached = cache.get(source);
	if (cached) return cached;
	let text = source;
	// A Meting single-song response may point to a separate LRC file.
	// Allow only one follow-up request and share the original abort signal.
	for (let hop = 0; hop < 2; hop++) {
		if (text.trimStart().startsWith("[") || text.includes("\n")) break;
		const url = new URL(text, location.origin);
		if (!["https:", "http:"].includes(url.protocol)) return [];
		const response = await fetch(url, {
			signal,
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
		if (!response.ok) throw new Error("歌词请求失败");
		text = await response.text();
		if (!/^\s*(?:\{|\[\s*\{)/.test(text)) break;
		const payload = JSON.parse(text);
		const data = Array.isArray(payload) ? payload[0] : payload;
		const value = data?.lrc?.lyric ?? data?.lyric ?? data?.lrc ?? data?.lyrics;
		if (typeof value !== "string" || !value.trim()) return [];
		text = value.trim();
		if (!/^https?:\/\//i.test(text) && !text.startsWith("/")) break;
	}
	const lines = typeof text === "string" ? parseLyrics(text) : [];
	if (lines.length && !signal.aborted) {
		if (cache.size >= 8) cache.delete(cache.keys().next().value!);
		cache.set(source, lines);
	}
	return lines;
}
