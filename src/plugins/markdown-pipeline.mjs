import { pluginCollapsibleSections } from "@expressive-code/plugin-collapsible-sections";
import { pluginLineNumbers } from "@expressive-code/plugin-line-numbers";
import { pluginLanguageLogo } from "ec-lang-logo";
import "katex/dist/contrib/mhchem.mjs";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import rehypeCodeGroup from "rehype-code-group";
import rehypeComponents from "rehype-components";
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
import remarkDirective from "remark-directive";
import remarkMath from "remark-math";
import remarkSectionize from "remark-sectionize";
import { pluginCustomCopyButton } from "./expressive-code/custom-copy-button.ts";
import { pluginCollapsePreview } from "./expressive-code/collapse-preview.ts";
import { pluginLanguageBadge } from "./expressive-code/language-badge.ts";
import { AdmonitionComponent } from "./rehype-component-admonition.mjs";
import { GithubCardComponent } from "./rehype-component-github-card.mjs";
import { ImageGridComponent } from "./rehype-component-image-grid.mjs";
import { rehypeContentLinks } from "./rehype-content-links.mjs";
import { rehypeMarkdownImages } from "./rehype-markdown-images.mjs";
import { rehypeMathSpacing } from "./rehype-math-spacing.mjs";
import { rehypeMermaid } from "./rehype-mermaid.mjs";
import { rehypePlantuml } from "./rehype-plantuml.mjs";
import { rehypeProse } from "./rehype-prose.mjs";
import { rehypeWrapTable } from "./rehype-wrap-table.mjs";
import { remarkAutoImageGrid } from "./remark-auto-image-grid.mjs";
import { remarkCodeNotes } from "./remark-code-notes.mjs";
import { remarkContent } from "./remark-content.mjs";
import { parseDirectiveNode } from "./remark-directive-rehype.js";
import { remarkEscapeNumericColons } from "./remark-escape-numeric-colons.mjs";
import { remarkFixGithubAdmonitions } from "./remark-fix-github-admonitions.js";
import { remarkMarkSectionized } from "./remark-mark-sectionized.mjs";
import { remarkMermaid } from "./remark-mermaid.js";
import { remarkPlantuml } from "./remark-plantuml.mjs";
import { remarkWikiLink } from "./remark-wiki-link.mjs";

export function codeOptions(expressiveCodeConfig, { deferLines = true } = {}) {
	return {
		themes: [expressiveCodeConfig.lightTheme, expressiveCodeConfig.darkTheme],
		plugins: [
			pluginCollapsibleSections(),
			pluginLineNumbers(),
			...(expressiveCodeConfig.languageBadge.enable ? [pluginLanguageBadge()] : []),
			...(expressiveCodeConfig.languageLogo.enable
				? [
						pluginLanguageLogo({
							color: expressiveCodeConfig.languageLogo.color ?? "mono",
							excludedLangs: expressiveCodeConfig.languageLogo.excludedLangs ?? [],
						}),
					]
				: []),
			pluginCustomCopyButton(),
			pluginCollapsePreview(expressiveCodeConfig.collapsible, deferLines),
		],
		defaultProps: {
			wrap: expressiveCodeConfig.defaultWrap,
			overridesByLang: {
				shellsession: { showLineNumbers: false },
				bash: { frame: "code" },
				shell: { frame: "code" },
				sh: { frame: "code" },
				zsh: { frame: "code" },
			},
		},
		styleOverrides: {
			codeBackground: "var(--codeblock-bg)",
			borderRadius: "0.75rem",
			borderColor: "none",
			// 代码块操作沿用站点字体，代码正文仍使用等宽字体。
			uiFontFamily: "var(--font-sans)",
			codeFontSize: "0.875rem",
			codeFontFamily:
				"var(--font-jetbrains-mono, ui-monospace), SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
			codeLineHeight: "1.5rem",
			frames: {
				editorBackground: "var(--codeblock-bg)",
				terminalBackground: "var(--codeblock-bg)",
				terminalTitlebarBackground: "var(--codeblock-bg)",
				editorTabBarBackground: "var(--codeblock-bg)",
				editorActiveTabBackground: "none",
				editorActiveTabIndicatorBottomColor: "var(--primary)",
				editorActiveTabIndicatorTopColor: "none",
				editorTabBarBorderBottomColor: "var(--codeblock-bg)",
				terminalTitlebarBorderBottomColor: "none",
			},
			textMarkers: {
				delHue: 0,
				insHue: 180,
				markHue: 250,
			},
		},
		frames: {
			showCopyToClipboardButton: false,
		},
	};
}

export function markdownOptions({ expressiveCodeConfig, markdownConfig, permalinkConfig, siteConfig }) {
	return {
		remarkPlugins: [
			remarkMath,
			remarkContent,
			remarkFixGithubAdmonitions,
			remarkDirective,
			remarkEscapeNumericColons,
			...(markdownConfig.wikiLink.enable
				? [
						[
							remarkWikiLink,
							{
								...markdownConfig.wikiLink,
								permalink: permalinkConfig,
								imageApi: siteConfig.banner.imageApi,
								noReferrerDomains: siteConfig.imageOptimization?.noReferrerDomains ?? [],
							},
						],
					]
				: []),
			...(markdownConfig.autoImageGrid.enable
				? [[remarkAutoImageGrid, markdownConfig.autoImageGrid]]
				: []),
			parseDirectiveNode,
			remarkCodeNotes,
			remarkMermaid,
			[remarkPlantuml, markdownConfig.plantuml],
			remarkSectionize,
			remarkMarkSectionized,
		],
		rehypePlugins: [
			rehypeMathSpacing,
			[rehypeKatex, { strict: "ignore" }],
			[
				rehypeContentLinks,
				{
					siteUrl: siteConfig.siteURL,
					target: "_blank",
					rel: ["nofollow", "noopener", "noreferrer"],
				},
			],
			rehypeSlug,
			rehypeProse,
			...(expressiveCodeConfig.codeGroup.enable ? [rehypeCodeGroup] : []),
			rehypeWrapTable,
			rehypeMermaid,
			rehypePlantuml,
			[
				rehypeComponents,
				{
					components: {
						github: GithubCardComponent,
						grid: ImageGridComponent,
						note: (x, y) => AdmonitionComponent(x, y, "note"),
						tip: (x, y) => AdmonitionComponent(x, y, "tip"),
						important: (x, y) => AdmonitionComponent(x, y, "important"),
						caution: (x, y) => AdmonitionComponent(x, y, "caution"),
						warning: (x, y) => AdmonitionComponent(x, y, "warning"),
						info: (x, y) => AdmonitionComponent(x, y, "note"),
						abstract: (x, y) => AdmonitionComponent(x, y, "note"),
						summary: (x, y) => AdmonitionComponent(x, y, "note"),
						tldr: (x, y) => AdmonitionComponent(x, y, "note"),
						todo: (x, y) => AdmonitionComponent(x, y, "note"),
						hint: (x, y) => AdmonitionComponent(x, y, "tip"),
						success: (x, y) => AdmonitionComponent(x, y, "tip"),
						check: (x, y) => AdmonitionComponent(x, y, "tip"),
						done: (x, y) => AdmonitionComponent(x, y, "tip"),
						question: (x, y) => AdmonitionComponent(x, y, "important"),
						help: (x, y) => AdmonitionComponent(x, y, "important"),
						faq: (x, y) => AdmonitionComponent(x, y, "important"),
						attention: (x, y) => AdmonitionComponent(x, y, "warning"),
						failure: (x, y) => AdmonitionComponent(x, y, "caution"),
						fail: (x, y) => AdmonitionComponent(x, y, "caution"),
						missing: (x, y) => AdmonitionComponent(x, y, "caution"),
						danger: (x, y) => AdmonitionComponent(x, y, "caution"),
						error: (x, y) => AdmonitionComponent(x, y, "caution"),
						bug: (x, y) => AdmonitionComponent(x, y, "caution"),
						example: (x, y) => AdmonitionComponent(x, y, "note"),
						quote: (x, y) => AdmonitionComponent(x, y, "note"),
						cite: (x, y) => AdmonitionComponent(x, y, "note"),
					},
				},
			],
			[
				rehypeAutolinkHeadings,
				{
					behavior: "append",
					properties: {
						className: ["anchor"],
					},
					content: {
						type: "element",
						tagName: "span",
						properties: {
							className: ["anchor-icon"],
							"data-pagefind-ignore": true,
						},
						children: [{ type: "text", value: "#" }],
					},
				},
			],
			[
				rehypeMarkdownImages,
				{
					noReferrerDomains: siteConfig.imageOptimization?.noReferrerDomains ?? [],
				},
			],
		],
	};
}
