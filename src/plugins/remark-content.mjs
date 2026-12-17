import { visit } from "unist-util-visit";
import { calculateWordCount } from "../utils/word-count.mjs";

export function remarkContent() {
	return (tree, { data }) => {
		// --- 安全性检查：确保 data.astro 存在 ---
		if (!data.astro) {
			data.astro = {};
		}
		if (!data.astro.frontmatter) {
			data.astro.frontmatter = {};
		}

		let fullText = ""; // 用于计算字数（包含全文）
		let excerpt = ""; // 用于存放摘要

		// 定义“手动摘要”的分隔符正则 (支持 或 ，忽略大小写)
		const moreTagRegex = /<!--\s*more\s*-->/i;
		let moreTagIndex = -1;

		// --- 遍历 AST 查找手动摘要分隔符 ---
		if (tree.children && Array.isArray(tree.children)) {
			moreTagIndex = tree.children.findIndex(
				(node) =>
					node.type === "html" && node.value && moreTagRegex.test(node.value),
			);
		}

		// --- 计算摘要 (Excerpt) ---
		if (moreTagIndex !== -1) {
			// 提取它之前的所有内容
			const excerptNodes = tree.children.slice(0, moreTagIndex);
			excerpt = excerptNodes.map(getNodeText).join("");
		} else {
			// 提取第一个非空的段落
			if (tree.children && Array.isArray(tree.children)) {
				for (const node of tree.children) {
					if (node.type === "paragraph") {
						const text = getNodeText(node);
						// 确保提取出的文本不是仅包含空白字符
						if (text && text.trim().length > 0) {
							excerpt = text;
							break;
						}
					}
				}
			}
		}

		// 从语法树收集可读文字，包含行内代码，排除代码块、链接地址和 HTML 标签。
		visit(tree, (node) => {
			if (node.type === "text" || node.type === "inlineCode") {
				fullText += `${node.value} `;
			}
		});

		const { minutes, words } = calculateWordCount(fullText);
		data.astro.frontmatter.excerpt = excerpt;
		data.astro.frontmatter.minutes = minutes;
		data.astro.frontmatter.words = words;
	};
}

/**
 * 辅助函数：递归从节点中提取纯文本
 */
function getNodeText(node) {
	// 安全性检查
	if (!node) {
		return "";
	}

	// 如果是文本节点，直接返回
	if (node.type === "text") {
		return node.value || "";
	}

	// 如果是图片，提取 alt 文本 (可选，这里选择提取以保持语义)
	if (node.type === "image") {
		return node.alt || "";
	}

	// 跳过代码块和 HTML 标签
	if (
		node.type === "code" ||
		node.type === "inlineCode" ||
		node.type === "html"
	) {
		return "";
	}

	// 递归处理子节点
	if (node.children && Array.isArray(node.children)) {
		return node.children.map(getNodeText).join("");
	}

	return "";
}
