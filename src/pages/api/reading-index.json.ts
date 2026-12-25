import { parse } from "node-html-parser";
import { getSortedPosts } from "@/utils/content-utils";
import { formatDateToYYYYMMDD } from "@/utils/date-utils";
import {
	getPostUrl,
	getPostUrlByAlias,
	getPostUrlBySlug,
} from "@/utils/url-utils";

// This is also the allowlist for opening another article in the reading pane.
// No raw HTML, file paths, attachments, protected entries or drafts are serialized.
export async function GET() {
	const entries = await getSortedPosts();
	return Response.json(
		entries.flatMap((entry) => {
			const { data } = entry;
			if (data.encrypted || data.draft || data.hideHomeContent) return [];
			const page = parse(entry.rendered?.html ?? "");
			const summary = [data.description.trim()];
			for (const paragraph of page.querySelectorAll("p")) {
				if (summary.join(" ").length >= 300) break;
				if (paragraph.querySelector("script,style,iframe,.katex,code,img"))
					continue;
				const text = paragraph.text.replace(/\s+/g, " ").trim();
				if (text && !summary.includes(text)) summary.push(text);
			}
			const paths = new Set([getPostUrl(entry), getPostUrlBySlug(entry.id)]);
			if (data.alias) paths.add(getPostUrlByAlias(data.alias));
			return [
				{
					paths: [...paths],
					title: data.title,
					date: formatDateToYYYYMMDD(data.published, data._publishedDateOnly),
					category: data.category,
					tags: data.tags,
					description: summary.filter(Boolean).join("\n").slice(0, 380),
				},
			];
		}),
	);
}
