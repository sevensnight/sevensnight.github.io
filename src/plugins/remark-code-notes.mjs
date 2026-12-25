import { visit } from "unist-util-visit";

const text = (value) => ({ type: "text", value });
const element = (hName, className, children, properties = {}) => ({
	type: "codeNoteElement",
	data: { hName, hProperties: { className: [className], ...properties } },
	children,
});

// Parse before highlighting so line numbers refer to source lines, including
// blank ones. Keep the original Markdown nodes for links, math and emphasis.
function parseRow(item, total, starts) {
	const paragraph = item.children[0];
	const first = paragraph?.children?.[0];
	if (paragraph?.type !== "paragraph" || first?.type !== "text") return;
	// With no space after an ASCII colon remark-directive parses ":word"
	// as a text directive. Only recover a bare word after a line reference.
	const next = paragraph.children[1];
	const bare =
		next?.type === "textDirective" &&
		!next.children.length &&
		!Object.keys(next.attributes || {}).length &&
		/^\s*\d+(?:\s*[-–]\s*\d+)?$/.test(first.value);
	const value = bare ? first.value + ":" + next.name : first.value;
	const match = /^\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*[:：]\s*/.exec(value);
	if (!match) return;
	const start = Number(match[1]);
	const end = Number(match[2] ?? start);
	const rest = value.slice(match[0].length);
	if (
		!start ||
		end < start ||
		end > total ||
		starts.has(start) ||
		(!rest.trim() &&
			paragraph.children.length === 1 &&
			item.children.length === 1)
	)
		return;
	starts.add(start);
	return { item, first, rest, start, end, bare };
}

export function remarkCodeNotes() {
	return (tree) => {
		visit(tree, "containerDirective", (node, index, parent) => {
			if (node.name !== "code-notes") return;
			const code = parent.children[index - 1];
			const [list] = node.children;
			const validBlock =
				code?.type === "code" && !/^(mermaid|plantuml)$/i.test(code.lang);
			const total = validBlock ? code.value.split("\n").length : 0;
			const starts = new Set();
			const rows =
				node.children.length === 1 && list.type === "list"
					? list.children.map((item) => parseRow(item, total, starts))
					: [];

			// A typo must not hide the author's explanations or silently point
			// at a different line. Validate the whole list before changing it.
			if (!rows.length || rows.some((row) => !row)) {
				const warning = validBlock
					? "代码旁注未关联，请检查行号范围、重复起始行和说明格式（如「- 2：说明」）。"
					: "请将代码旁注紧跟在要解释的代码块之后。";
				node.data = {
					hName: "aside",
					hProperties: { className: ["code-notes-warning"] },
				};
				node.children.unshift(
					element("strong", "code-note-warning", [text(warning)]),
				);
				return;
			}

			node.data = {
				hName: "aside",
				hProperties: { className: ["code-notes"], ariaLabel: "代码旁注" },
			};
			rows.sort((a, b) => a.start - b.start);
			node.children = rows.map(({ item, first, rest, start, end, bare }, i) => {
				first.value = rest;
				if (bare) item.children[0].children.splice(1, 1);
				const range = start === end ? String(start) : start + "–" + end;
				return element(
					"div",
					"code-note-row",
					[
						element(
							"span",
							"code-note-ref",
							[
								element("span", "code-note-number", [text(String(i + 1))]),
								text("第 " + range + " 行"),
							],
							{ dataPagefindIgnore: "" },
						),
						element("div", "code-note-text", item.children),
					],
					{ dataNoteStart: start, dataNoteEnd: end },
				);
			});
		});
	};
}
