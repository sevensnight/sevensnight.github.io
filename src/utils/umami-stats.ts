// 只使用公开的分享 ID。分享令牌仅用于当次查询，不写入缓存。
const API = "https://cloud.umami.is/analytics/us/api";
const SHARE_ID = "NHjdXrjmk6mBgCEJ";
const CACHE_KEY = `umami-stats:${SHARE_ID}`;
const CACHE_DURATION = 5 * 60 * 1000;

type Stats = { pageviews: number; visitors: number; visits: number };
type CachedStats = { data: Stats; timestamp: number };

function parseCount(field: unknown): number {
	// 兼容 Umami 返回的数字和 { value, change } 两种格式，包括真实的 0。
	const value = field && typeof field === "object" && "value" in field
		? field.value
		: field;
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
		throw new Error("Invalid Umami count");
	}
	return value;
}

function parseStats(stats: Record<string, unknown>): Stats {
	return {
		pageviews: parseCount(stats.pageviews),
		visitors: parseCount(stats.visitors),
		visits: parseCount(stats.visits),
	};
}

function readCache(): CachedStats | undefined {
	try {
		const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
		if (Number.isFinite(cached?.timestamp) && cached.timestamp <= Date.now()) {
			return { data: parseStats(cached.data), timestamp: cached.timestamp };
		}
	} catch {
		// 隐私模式禁用了 localStorage，或已有缓存损坏。
	}
}

async function fetchStats(): Promise<Stats> {
	const signal = AbortSignal.timeout(12_000);
	const share = await fetch(`${API}/share/${SHARE_ID}`, { signal });
	if (!share.ok) throw new Error(`Umami share: ${share.status}`);
	const { websiteId, token } = await share.json();
	if (!websiteId || !token) throw new Error("Invalid Umami share");

	const params = new URLSearchParams({ startAt: "0", endAt: String(Date.now()) });
	const response = await fetch(`${API}/websites/${websiteId}/stats?${params}`, {
		signal,
		headers: { "x-umami-share-token": token, "x-umami-share-context": "1" },
	});
	if (!response.ok) throw new Error(`Umami stats: ${response.status}`);
	return parseStats(await response.json());
}

let cache: CachedStats | undefined;
let pending: Promise<Stats> | undefined;

// 资料卡、侧栏与抽屉共用一次请求。失败后允许下次挂载重新尝试。
export async function getSiteStats(): Promise<Stats> {
	if (pending) return pending;
	cache ??= readCache();
	if (cache && Date.now() - cache.timestamp < CACHE_DURATION) return cache.data;

	pending = fetchStats();
	try {
		const data = await pending;
		cache = { data, timestamp: Date.now() };
		try {
			localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
		} catch {
			// 写入失败不影响当前页面和后续 Swup 切换使用内存缓存。
		}
		return data;
	} finally {
		pending = undefined;
	}
}
