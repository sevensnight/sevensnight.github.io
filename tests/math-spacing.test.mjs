import assert from "node:assert/strict";
import { test } from "node:test";
import { rehypeMathSpacing } from "../src/plugins/rehype-math-spacing.mjs";

test("只处理公式里的不可见字符，保留普通代码块", () => {
	const value = "f\u2061(x)\u2009+\u200By";
	const makeNode = (language) => ({
		type: "element",
		tagName: "code",
		properties: { className: ["language-" + language] },
		children: [{ type: "text", value }],
	});
	const math = makeNode("math");
	const code = makeNode("js");
	rehypeMathSpacing()({ type: "root", children: [math, code] });
	assert.equal(math.children[0].value, "f(x)\\,+y");
	assert.equal(code.children[0].value, value);
});
