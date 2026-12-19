import postcssImport from "postcss-import";
import postcssNesting from "postcss-nesting";

// [class~="not-prose"] * can invalidate all descendants on unrelated class
// changes. The equivalent class selector keeps the exact same specificity.
export const proseClassSelector = {
	postcssPlugin: "sevensnight-prose-class",
	Rule(rule) {
		if (!rule.selector.includes("not-prose")) return;
		const next = rule.selector.replace(
			/\[class~=(["']?)not-prose\1\]/g,
			".not-prose",
		);
		if (next !== rule.selector) rule.selector = next;
	},
};

export default {
	plugins: [postcssImport(), postcssNesting(), proseClassSelector],
};
