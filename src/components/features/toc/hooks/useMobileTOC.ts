import {
	extractHeadings,
	generateTOCItems,
	getTOCConfig,
} from "../utils/toc-utils";

export interface PostItem {
	title: string;
	url: string;
	category?: string;
	pinned?: boolean;
}

// 与桌面目录使用相同的正文范围、深度和编号，排除页面外层的装饰标题。
export function generateMobileTOC() {
	const container = document.getElementById("post-container")
		? "#post-container"
		: "#swup-container";
	return generateTOCItems(extractHeadings(container), getTOCConfig());
}

/**
 * 生成文章列表项（首页使用）
 */
export function generatePostItems(): PostItem[] {
	const links = document.querySelectorAll<HTMLAnchorElement>(
		"#post-list-container a[data-post-link]",
	);
	const items: PostItem[] = [];
	for (const link of links) {
		const url = link.getAttribute("href");
		const title = link.textContent?.replace(/\s+/g, " ").trim();
		if (url && title) {
			items.push({
				title,
				url,
				category: link.dataset.postCategory,
				pinned: link.dataset.postPinned === "true",
			});
		}
	}
	return items;
}

export function checkIsHomePage(): boolean {
	return document.getElementById("post-list-container") !== null;
}

export { scrollToHeading } from "../utils/toc-utils";
