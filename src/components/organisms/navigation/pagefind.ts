import type { SearchResult } from "@/global";

interface Pagefind {
	search(text: string): Promise<{
		results: { data(): Promise<SearchResult> }[];
	}>;
}

/** 多次输入共用初始化请求，失效的查询不再请求结果详情。 */
export function createSearch(load: () => Promise<Pagefind>) {
	let pending: Promise<Pagefind> | undefined;
	return async (text: string, signal: AbortSignal) => {
		pending ??= load().catch((error) => {
			pending = undefined;
			throw error;
		});
		const api = await pending;
		if (signal.aborted) return [];
		const response = await api.search(text);
		if (signal.aborted) return [];
		return Promise.all(response.results.map((item) => item.data()));
	};
}
