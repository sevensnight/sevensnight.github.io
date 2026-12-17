import { visit } from "unist-util-visit";

// 从排版软件复制来的不可见字符没有 KaTeX 字形。只在公式中转换，保留正文和代码。
export function rehypeMathSpacing() {
	return (tree) => {
		visit(tree, "element", (node) => {
			const classes = node.properties?.className;
			if (!Array.isArray(classes) || !classes.includes("language-math")) return;
			for (const child of node.children) {
				if (child.type === "text") {
					child.value = child.value
						.replace(/[\u200B\u2061]/g, "")
						.replace(/\u2009/g, "\\,");
				}
			}
		});
	};
}
