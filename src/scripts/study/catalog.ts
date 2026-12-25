export interface ReadingEntry {
	paths: string[];
	title: string;
	date: string;
	category?: string;
	tags?: string[];
	description: string;
}

let cached: ReadingEntry[] | undefined;

export async function catalog(signal: AbortSignal) {
	if (cached) return cached;
	const result = await fetch(import.meta.env.BASE_URL.replace(/\/$/, "") + "/api/reading-index.json", {
		signal,
		credentials: "omit",
		redirect: "error",
	});
	if (!result.ok) throw new Error("目录暂不可用");
	const entries: ReadingEntry[] = await result.json();
	if (!signal.aborted && import.meta.env.PROD) cached = entries;
	return entries;
}
