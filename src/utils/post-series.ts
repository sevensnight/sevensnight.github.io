// Existing articles keep their original files and permalinks. A post's
// frontmatter takes precedence, including an explicit empty series to opt out.
const competition = [
	"数字中国2025-RSSA",
	"数字中国决赛2025-数据删除与恢复",
	"IDEKCTF2025-wp",
	"MoeCTF2025-Crypto-wp",
];

interface Entry {
	id: string;
	url?: string;
	data: {
		title: string;
		published: Date;
		encrypted?: boolean;
		draft?: boolean;
		permalink?: string;
		series?: string;
		seriesOrder?: number;
	};
}

export function seriesFor({ data }: Entry) {
	if (data.encrypted || data.draft) return;
	const existing = competition.indexOf(data.permalink ?? "");
	const name = data.series?.trim() ?? (existing >= 0 ? "2025 赛事记录" : "");
	if (!name) return;
	const order =
		data.seriesOrder ??
		(existing >= 0 && name === "2025 赛事记录"
			? existing + 1
			: Number.POSITIVE_INFINITY);
	return { name, order };
}

export function collectSeries(posts: Entry[]) {
	const groups = new Map<
		string,
		{
			id: string;
			url: string;
			title: string;
			published: number;
			order: number;
		}[]
	>();
	for (const post of posts) {
		const membership = seriesFor(post);
		if (!membership || !post.url) continue;
		const { name, order } = membership;
		const items = groups.get(name) ?? [];
		items.push({
			id: post.id,
			url: post.url,
			title: post.data.title,
			published: post.data.published.getTime(),
			order,
		});
		groups.set(name, items);
	}
	return [...groups].map(([name, items]) => ({
		name,
		items: items.sort(
			(a, b) =>
				a.order - b.order ||
				a.published - b.published ||
				a.id.localeCompare(b.id),
		),
	}));
}

export type PostSeries = ReturnType<typeof collectSeries>[number];

export function seriesWindow(size: number, current: number) {
	const start = Math.max(0, Math.min(current - 3, size - 7));
	return { start, end: Math.min(start + 7, size) };
}
