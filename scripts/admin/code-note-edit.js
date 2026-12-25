const placeholder = "在这里写旁注";
const ticks = String.fromCharCode(96).repeat(3);
const starter = [
	ticks + "python",
	"width = 960",
	"height = round(width * 3 / 4)",
	"print(width, height)",
	ticks,
	"",
	":::code-notes",
	"- 1：将预览图的**宽度**设为 960 像素。",
	"- 2-3：按 $h = 3w/4$ 计算高度，再输出宽度和高度。",
	":::",
	"",
].join("\n");

// Textarea offsets use UTF-16 and LF. Return one insertion and the new
// selection, never a rewritten article. An existing note is only selected.
export function codeNoteEdit(source, start, end) {
	if (!source.trim()) {
		return { at: 0, insert: starter, from: starter.indexOf("将预览图"), to: starter.indexOf("。\n") + 1 };
	}
	const last = Math.max(start, end - 1);
	const lines = source.split("\n");
	let offset = 0;
	let fence;
	for (const line of lines) {
		const at = offset;
		offset += line.length + 1;
		if (!fence) {
			const open = /^ {0,3}(~{3,}|\x60{3,})(.*)$/.exec(line);
			if (open) {
				fence = { run: open[1], info: open[2].trim(), at: offset };
			}
			continue;
		}
		const close = /^ {0,3}(~{3,}|\x60{3,})[ \t]*$/.exec(line);
		if (!close?.[1].startsWith(fence.run)) continue;
		if (start >= fence.at && last < at && !/^(mermaid|plantuml)\b/i.test(fence.info)) {
			const lineNumber = (pos) => source.slice(fence.at, pos).split("\n").length;
			const first = lineNumber(start);
			const final = lineNumber(last);
			const range = first === final ? String(first) : first + "-" + final;
			const entry = "- " + range + "：" + placeholder;
			const after = offset - 1;
			const rest = source.slice(after);
			const header = /^(?:[ \t]*\n)+ {0,3}:::code-notes[ \t]*\n/.exec(rest);
			if (!header) {
				if (/^\s*:::code-notes\b/.test(rest)) return;
				const insert = "\n\n:::code-notes\n" + entry + "\n:::\n";
				const from = after + insert.indexOf(placeholder);
				return { at: after, insert, from, to: from + placeholder.length };
			}
			const begin = after + header[0].length;
			const stop = /^ {0,3}:::[ \t]*$/m.exec(source.slice(begin));
			if (!stop) return;
			const block = source.slice(begin, begin + stop.index);
			const entries = /^ {0,3}[-*+]\s+(\d+)(?:[ \t]*[-–][ \t]*\d+)?[ \t]*[:：][ \t]*/gm;
			for (const match of block.matchAll(entries)) {
				if (Number(match[1]) !== first) continue;
				const from = begin + match.index + match[0].length;
				return { from, to: source.indexOf("\n", from) };
			}
			const pos = begin + stop.index;
			const to = pos + entry.length;
			return { at: pos, insert: entry + "\n", from: to - placeholder.length, to };
		}
		fence = null;
	}
}
