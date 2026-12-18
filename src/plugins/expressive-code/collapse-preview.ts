import { definePlugin } from "@expressive-code/core";
import type { ExpressiveCodeConfig } from "../../types/config";

// 直接给代码块写入行数，浏览器首次绘制时就能留出准确的折叠高度。
export function pluginCollapsePreview(config: ExpressiveCodeConfig["collapsible"]) {
	return definePlugin({
		name: "Collapse preview",
		hooks: {
			postprocessRenderedBlockGroup({ renderedGroupContents, renderData }) {
				if (!config.enable || renderedGroupContents.length !== 1) return;
				const lineCount = renderedGroupContents[0].codeBlock.getLines().length;
				const props = renderData.groupAst.properties;
				props["data-code-line-count"] = lineCount;
				if (!config.defaultCollapsed || lineCount < config.lineThreshold) return;
				if (!Number.isInteger(config.previewLines) || config.previewLines < 1) return;

				props["data-collapse-preview"] = "";
				props.style = `${props.style ? `${props.style};` : ""}--code-collapse-preview-lines:${config.previewLines}`;
			},
		},
	});
}
