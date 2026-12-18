import type { CollectionEntry } from "astro:content";
import { permalinkConfig } from "@/config";
import { PAGE_SIZE } from "@/constants/constants";
import { getSortedPosts } from "./content-utils";
import { generatePermalinkSlug } from "./permalink-utils";
import { removeFileExtension } from "./url-utils";

type Entry = CollectionEntry<"posts">;
type Route<K extends string> = {
	params: Record<K, string>;
	props: { entry: Entry };
};

// 两种入口共用路由清单。提前检查冲突，避免构建时一篇文章覆盖另一篇。
export async function articlePaths() {
	const entries = await getSortedPosts();
	const permalink: Route<"permalink">[] = [];
	const slug: Route<"slug">[] = [];
	const registered = new Map<string, string>();
	for (const name of Object.keys(import.meta.glob("../pages/*.astro"))) {
		if (!name.includes("["))
			registered.set(name.split("/").pop()!.slice(0, -6), name);
	}
	for (let page = 2; page <= Math.ceil(entries.length / PAGE_SIZE); page++) {
		registered.set(String(page), "首页分页");
	}

	function claim(route: string, entry: Entry) {
		const key = decodeURIComponent(route).normalize("NFC");
		if (
			!key ||
			/[?#\\]/.test(key) ||
			key.split("/").some((part) => !part || part === "." || part === "..")
		) {
			throw new Error(`无效文章路径 /${route}/ · ${entry.id}`);
		}
		const previous = registered.get(key);
		if (previous && previous !== entry.id) {
			throw new Error(`重复文章路径 /${route}/ · ${previous} 与 ${entry.id}`);
		}
		registered.set(key, entry.id);
		return !previous;
	}

	for (const entry of entries) {
		const addSlug = (name: string) => {
			if (claim("posts/" + name, entry))
				slug.push({ params: { slug: name }, props: { entry } });
		};
		addSlug(removeFileExtension(entry.id));
		if (entry.data.permalink || permalinkConfig.enable) {
			const name = generatePermalinkSlug(entry);
			if (claim(name, entry))
				permalink.push({ params: { permalink: name }, props: { entry } });
		}
		if (entry.data.alias) {
			addSlug(
				entry.data.alias.replace(/^\/+|\/+$/g, "").replace(/^posts\//, ""),
			);
		}
	}
	return { permalink, slug };
}
