import { existsSync, readFileSync, watch } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { siteConfig } from "../../src/config/siteConfig.ts";

// Only read literal theme settings. Never evaluate configuration changes in the editor.
function themeFields(file, override) {
	if (!existsSync(file)) return {};
	const tree = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
	if (tree.parseDiagnostics.length) throw new Error("配置编辑中");
	const root = override ? tree.statements.find(ts.isExportAssignment)?.expression :
		tree.statements.filter(ts.isVariableStatement).flatMap(node => [...node.declarationList.declarations])
			.find(item => item.name.getText(tree) === "siteConfig")?.initializer;
	function field(node, name) {
		while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node))) node = node.expression;
		if (!node || !ts.isObjectLiteralExpression(node)) return;
		return node.properties.find(item => ts.isPropertyAssignment(item) && item.name.text === name)?.initializer;
	}
	const theme = field(root, "themeColor");
	const hue = field(theme, "hue");
	const fixed = field(theme, "fixed");
	const options = {};
	if (hue && ts.isNumericLiteral(hue) && Number(hue.text) <= 360) options.hue = Number(hue.text);
	if (fixed && [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(fixed.kind))
		options.fixed = fixed.kind === ts.SyntaxKind.TrueKeyword;
	return options;
}

export function editorTheme(root) {
	const folder = join(root, "src", "config");
	const subscribers = new Set();
	let watcher, timer;
	let state = { hue: siteConfig.themeColor.hue, fixed: Boolean(siteConfig.themeColor.fixed) };
	function send() {
		for (const stream of subscribers) stream.write(`data: ${JSON.stringify(state)}\n\n`);
	}
	function read() {
		try {
			const config = { ...siteConfig.themeColor, ...themeFields(join(folder, "siteConfig.ts"), false),
				...themeFields(join(folder, "overrides", "siteConfig.ts"), true) };
			if (config.hue === state.hue && Boolean(config.fixed) === state.fixed) return;
			state = { hue: config.hue, fixed: Boolean(config.fixed) };
			send();
		} catch { /* Keep the previous palette until a partial save has finished. */ }
	}
	read();
	if (existsSync(folder)) {
		try {
			watcher = watch(folder, { recursive: true, persistent: false }, (_, filename) => {
				if (filename && !/(^|[/\\])siteConfig\.ts$/.test(filename)) return;
				clearTimeout(timer);
				timer = setTimeout(read, 120);
			});
			watcher.on("error", () => watcher.close());
		} catch { /* Watching is optional on network drives. */ }
	}
	return {
		snapshot: () => JSON.stringify(state),
		preview(hue, time) {
			if (state.fixed || time <= (state.time ?? 0)) return;
			state = { ...state, preview: hue, time };
			send();
		},
		subscribe(response) {
			response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
			response.write(`data: ${JSON.stringify(state)}\n\n`);
			subscribers.add(response);
			response.on("close", () => subscribers.delete(response));
		},
		close() {
			watcher?.close();
			clearTimeout(timer);
			for (const stream of subscribers) stream.end();
		},
	};
}
