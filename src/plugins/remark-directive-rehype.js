import { h } from "hastscript";
import { visit } from "unist-util-visit";

export function parseDirectiveNode() {
	return (tree, { _data }) => {
		visit(tree, (node) => {
			if (
				node.type === "containerDirective" ||
				node.type === "leafDirective" ||
				node.type === "textDirective"
			) {
				// biome-ignore lint/suspicious/noAssignInExpressions: <check later>
				const data = node.data || (node.data = {});
				node.attributes = node.attributes || {};
				// A colon directly before Chinese prose or a number is commonly
				// parsed as an empty directive. Keep labeled/attributed directives.
				if (
					node.type === "textDirective" &&
					/\p{Script=Han}|^\d/u.test(node.name) &&
					!node.children.length &&
					!Object.keys(node.attributes).length &&
					node.position?.end.offset - node.position?.start.offset ===
						node.name.length + 1
				) {
					// Restore the text after slug generation to keep existing heading links.
					data.hName = "span";
					data.hProperties = { dataProseColon: node.name };
					return;
				}
				if (
					node.children.length > 0 &&
					node.children[0].data &&
					node.children[0].data.directiveLabel
				) {
					// Add a flag to the node to indicate that it has a directive label
					node.attributes["has-directive-label"] = true;
				}
				const hast = h(node.name, node.attributes);

				data.hName = hast.tagName;
				data.hProperties = hast.properties;
			}
		});
	};
}
