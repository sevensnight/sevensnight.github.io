import { siteConfig } from "@/config";
import { buildBacklinks } from "./backlinks";
import { getSortedPosts } from "./content-utils";
import { getPostUrl, getPostUrlByAlias, getPostUrlBySlug } from "./url-utils";

async function graph() {
	const posts = await getSortedPosts();
	const sources = posts
		.filter(({ data }) => !data.encrypted && !data.draft && !data.hideHomeContent)
		.map(entry => ({
			url: getPostUrl(entry),
			paths: [
				getPostUrlBySlug(entry.id),
				...(entry.data.alias ? [getPostUrlByAlias(entry.data.alias)] : []),
			],
			title: entry.data.title,
			html: entry.rendered?.html ?? "",
		}));
	return buildBacklinks(sources, new URL(siteConfig.siteURL));
}

let cached: ReturnType<typeof graph> | undefined;
export async function incomingLinks(url: string) {
	if (import.meta.env.PROD) cached ??= graph();
	const links = await (cached ?? graph());
	return links.get(url) ?? [];
}
