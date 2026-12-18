import type { SearchResult } from "@/global";

interface SearchOptions {
	category?: string;
	newest?: boolean;
}

interface Pagefind {
	search(
		text: string,
		options?: {
			filters?: { category: string };
			sort?: { date: "desc" };
		},
	): Promise<{
		results: { data(): Promise<SearchResult> }[];
	}>;
}

export interface SearchPage {
	total: number;
	read(offset: number, count: number): Promise<SearchResult[]>;
}

/** 提交查询只获取匹配项，滚动下一页时再按需解压详情。 */
export function createPagedSearch(load: () => Promise<Pagefind>) {
	let pending: Promise<Pagefind> | undefined;
	return async (
		text: string,
		signal: AbortSignal,
		options: SearchOptions = {},
	): Promise<SearchPage | undefined> => {
		pending ??= load().catch((error) => {
			pending = undefined;
			throw error;
		});
		const api = await pending;
		if (signal.aborted) return;
		const { results } = await api.search(text, {
			...(options.category ? { filters: { category: options.category } } : {}),
			...(options.newest ? { sort: { date: "desc" } } : {}),
		});
		if (signal.aborted) return;
		return {
			total: results.length,
			async read(offset, count) {
				if (signal.aborted) return [];
				const matches = await Promise.all(
					results.slice(offset, offset + count).map((item) => item.data()),
				);
				return signal.aborted ? [] : matches;
			},
		};
	};
}

export function createSearch(load: () => Promise<Pagefind>) {
	const search = createPagedSearch(load);
	return async (text: string, signal: AbortSignal) => {
		const page = await search(text, signal);
		return page ? page.read(0, page.total) : [];
	};
}

export function recentQueries(items: unknown, latest = ""): string[] {
	const list: unknown[] = Array.isArray(items) ? items : [];
	const unique = new Map<string, string>();
	for (const item of [latest, ...list]) {
		if (typeof item !== "string") continue;
		const value = item.trim();
		const key = value.toLowerCase();
		if (value && value.length <= 80 && !unique.has(key)) unique.set(key, value);
		if (unique.size === 5) break;
	}
	return [...unique.values()];
}
