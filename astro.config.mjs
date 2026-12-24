import { unified } from "@astrojs/markdown-remark";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import svelte, { vitePreprocess } from "@astrojs/svelte";
import { pluginCollapsibleSections } from "@expressive-code/plugin-collapsible-sections";
import { pluginLineNumbers } from "@expressive-code/plugin-line-numbers";
import swup from "@swup/astro";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";
import expressiveCode from "astro-expressive-code";
import icon from "astro-icon";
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

import { omitDuplicateBanners, publishedPages } from "./scripts/publication.mjs";
import { verifyMusicSnapshot } from "./scripts/prepare-music.mjs";
import { subsetCjk } from "./scripts/subset-cjk.mjs";
import {
	expressiveCodeConfig,
	markdownConfig,
	musicPlayerConfig,
	permalinkConfig,
	siteConfig,
} from "./src/config/index.ts";
import { getTranslation } from "./src/i18n/translation.ts";
import { buildIconInclude, offlineSvelteIcons } from "./src/plugins/astro-icon-include.mjs";
import { pluginCustomCopyButton } from "./src/plugins/expressive-code/custom-copy-button.js";
import { pluginCollapsePreview } from "./src/plugins/expressive-code/collapse-preview.ts";
import { pluginLanguageBadge } from "./src/plugins/expressive-code/language-badge.ts";
import { AdmonitionComponent } from "./src/plugins/rehype-component-admonition.mjs";
import { GithubCardComponent } from "./src/plugins/rehype-component-github-card.mjs";
import { ImageGridComponent } from "./src/plugins/rehype-component-image-grid.mjs";
import { rehypeContentLinks } from "./src/plugins/rehype-content-links.mjs";
import { rehypeMarkdownImages } from "./src/plugins/rehype-markdown-images.mjs";
import { rehypeMathSpacing } from "./src/plugins/rehype-math-spacing.mjs";
import { rehypeMermaid } from "./src/plugins/rehype-mermaid.mjs";
import { rehypePlantuml } from "./src/plugins/rehype-plantuml.mjs";
import { rehypeWrapTable } from "./src/plugins/rehype-wrap-table.mjs";
import { remarkAutoImageGrid } from "./src/plugins/remark-auto-image-grid.mjs";
import { remarkContent } from "./src/plugins/remark-content.mjs";
import { parseDirectiveNode } from "./src/plugins/remark-directive-rehype.js";
import { remarkEscapeNumericColons } from "./src/plugins/remark-escape-numeric-colons.mjs";
import { remarkFixGithubAdmonitions } from "./src/plugins/remark-fix-github-admonitions.js";
import { remarkMarkSectionized } from "./src/plugins/remark-mark-sectionized.mjs";
import { remarkMermaid } from "./src/plugins/remark-mermaid.js";
import { remarkPlantuml } from "./src/plugins/remark-plantuml.mjs";
import { remarkWikiLink } from "./src/plugins/remark-wiki-link.mjs";
import { resolveFontMode } from "./src/utils/fontMode.ts";
import { preparePostImages } from "./scripts/post-images.mjs";

const publication = publishedPages();
const customFontsEnabled = resolveFontMode(siteConfig) === "custom";

// https://astro.build/config
export default defineConfig({
	fonts: customFontsEnabled
		? [
				{
					name: "JetBrains Mono",
					cssVariable: "--font-jetbrains-mono",
					provider: fontProviders.local(),
					options: {
						variants: ["normal", "italic"].map((style) => ({
							src: [`./node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-${style}.woff2`],
							weight: "100 800",
							style,
						})),
					},
				},
				{
					name: "Candy Beans",
					cssVariable: "--font-body",
					provider: fontProviders.local(),
					options: {
						variants: [
							{
								src: ["./src/assets/fonts/candy-beans.woff2"],
								weight: "800",
								style: "normal",
								unicodeRange: ["U+0020-007E"],
							},
						],
					},
					// These variables are composed into --font-sans below. Keep their
					// fallback lists empty; otherwise a system fallback after this Latin
					// font prevents the following CJK font from ever being considered.
					fallbacks: [],
					optimizedFallbacks: false,
				},
				{
					name: "龚帆乐淘体",
					cssVariable: "--font-cjk",
					provider: fontProviders.local(),
					options: {
						variants: [
							{
								src: ["./src/assets/fonts/gongfanletaoti.woff2"],
								weight: "800",
								style: "normal",
							},
						],
					},
					// The final system fallback belongs to --font-sans, not this partial
					// CJK font stack.
					fallbacks: [],
					optimizedFallbacks: false,
				},
			]
		: [],

	site: siteConfig.siteURL,
	base: "/",
	trailingSlash: "always",
	compressHTML: true,

	output: "static",

	image: {
		layout: "constrained",
	},

	server: {
		port: 3000,
	},

	integrations: [
		{
			name: "sevensnight-post-images",
			hooks: { "astro:build:done": preparePostImages },
		},
		customFontsEnabled && {
			name: "sevensnight-cjk",
			hooks: {
				"astro:build:done": async (context) => {
					await subsetCjk(context, getTranslation(siteConfig.lang));
				},
			},
		},
		swup({
			theme: false,
			animationClass: "transition-swup-",
			containers: ["main"],
			smoothScrolling: false, // 禁用平滑滚动以提升性能，避免与锚点导航冲突
			cache: true,
			// Keep the navigation engine and its plugins in one entry. Waiting
			// for load + idle left early clicks to do a full page reload.
			loadOnIdle: false,
			// Only main is replaced. Our manager activates scripts in the new
			// content, keeping the navbar, music and wallpaper listeners intact.
			reloadScripts: false,
			preload: false, // 禁用预加载以提升性能
			accessibility: true,
			updateHead: process.env.NODE_ENV === "production",
			updateBodyClass: false,
			globalInstance: true,
			// 滚动相关配置优化
			resolveUrl: (url) => url,
			animateHistoryBrowsing: false,
			skipPopStateHandling: (event) => {
				// 跳过锚点链接的处理，让浏览器原生处理
				return event.state?.url?.includes("#");
			},
		}),
		{
			name: "sevensnight-navigation",
			hooks: {
				"astro:config:setup"({ injectScript }) {
					// Install our handlers in Swup's own entry. Even the first
					// intercepted click must be able to start the incoming scripts.
					injectScript("page", `
						import { initSwupManager } from "/src/scripts/swup-manager.ts";
						void initSwupManager();
					`);
				},
			},
		},
		icon({
			include: buildIconInclude(),
		}),
		expressiveCode({
			themes: [expressiveCodeConfig.lightTheme, expressiveCodeConfig.darkTheme],
			plugins: [
				pluginCollapsibleSections(),
				pluginLineNumbers(),
				...(expressiveCodeConfig.languageBadge.enable
					? [pluginLanguageBadge()]
					: []),
				...(expressiveCodeConfig.languageLogo.enable
					? [
							pluginLanguageLogo({
								color: expressiveCodeConfig.languageLogo.color ?? "mono",
								excludedLangs:
									expressiveCodeConfig.languageLogo.excludedLangs ?? [],
							}),
						]
					: []),
				pluginCustomCopyButton(),
				pluginCollapsePreview(expressiveCodeConfig.collapsible),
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
		}),
		svelte({
			preprocess: vitePreprocess(),
			// These views are mounted only by dynamic client imports. Ship their
			// scoped styles in the same lazy chunks, outside Astro's page CSS.
			dynamicCompileOptions({ filename }) {
				if (/[\\/](MusicStage|Lyrics|ReferencePane)\.svelte$/.test(filename)) {
					return { css: "injected" };
				}
			},
		}),
		{
			name: "sevensnight-indexable-pages",
			hooks: { "astro:build:done": publication.collect },
		},
		sitemap({ filter: publication.filter }),
		{
			name: "sevensnight-free-playlist",
			hooks: {
				"astro:build:done": ({ dir, logger }) => verifyMusicSnapshot(musicPlayerConfig, dir, logger),
			},
		},
		{
			name: "sevensnight-banner-originals",
			hooks: { "astro:build:done": omitDuplicateBanners },
		},
		mdx(),
	],
	markdown: {
		processor: unified({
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
									noReferrerDomains:
										siteConfig.imageOptimization?.noReferrerDomains ?? [],
								},
							],
						]
					: []),
				...(markdownConfig.autoImageGrid.enable
					? [[remarkAutoImageGrid, markdownConfig.autoImageGrid]]
					: []),
				parseDirectiveNode,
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
						noReferrerDomains:
							siteConfig.imageOptimization?.noReferrerDomains ?? [],
					},
				],
			],
		}),
	},
	vite: {
		environments: {
			client: {
				build: {
					rolldownOptions: {
						output: {
							codeSplitting: {
								groups: [{
									name: "site-shared",
									// Shared utilities used by multiple startup scripts. Keep
									// the article, gallery and audio features demand-loaded.
									test: /[/\\]src[/\\](?:config|i18n|utils|constants|scripts|components[/\\]features[/\\]toc)[/\\].*\.ts$/,
									tags: ["$initial"],
									minShareCount: 2,
								}],
							},
						},
					},
				},
			},
		},
		plugins: [
			tailwindcss(),
			offlineSvelteIcons(),
			{
				name: "sevensnight-preview-hue",
				apply: "serve",
				configureServer(server) {
					server.ws.on("sn:preview-hue", (value) => {
						if (!Number.isInteger(value?.hue) || value.hue < 0 || value.hue > 360 ||
							!Number.isSafeInteger(value.time)) return;
						// The browser stays on Vite's own socket. No editor connection
						// is attempted by a visitor of the published static site.
						void fetch("http://127.0.0.1:4399/preview-hue", {
							method: "POST",
							headers: {
								"X-SN-Preview-Hue": String(value.hue),
								"X-SN-Preview-Time": String(value.time),
							},
							redirect: "error",
							signal: AbortSignal.timeout(800),
						}).catch(() => { /* The optional editor is not running. */ });
					});
				},
			},
			{
				// 静态站点只发布一种界面语言，开发服务器和构建脚本仍能查询完整词典。
				name: "mizuki-browser-locale",
				apply: "build",
				load(id, options) {
					if (options?.ssr || !id.endsWith("/src/i18n/translation.ts")) return;
					const labels = getTranslation(siteConfig.lang || "en");
					return `const labels = ${JSON.stringify(labels)};
						export function i18n(key) { return labels[key]; }`;
				},
			},
		],
		// 开发环境预打包优化：将常用依赖提前编译，避免首次页面加载时 on-demand 编译导致 8s+ 的等待
		optimizeDeps: {
			include: [
				"svelte",
				"svelte/transition",
				"svelte/easing",
				"overlayscrollbars",
				"@fancyapps/ui",
				"marked",
				"sanitize-html",
				"qrcode",
			],
		},
		// 预热常用入口文件，让 Vite 在服务器启动后立即开始转换，而不是等到浏览器请求
		server: {
			warmup: {
				clientFiles: [
					"src/layouts/Layout.astro",
					"src/pages/index.astro",
					"src/components/widgets/music-player/MusicPlayer.svelte",
					"src/components/organisms/navigation/Search.svelte",
					"src/components/control/ThemeSwitch.svelte",
					"src/components/features/settings/DisplaySettings.svelte",
					"src/scripts/swup-manager.ts",
				],
			},
		},
		build: {
			// 静态资源处理优化，防止小图片转 base64 导致 HTML 体积过大
			assetsInlineLimit: 4096,
			// CSS 代码分割
			cssCodeSplit: true,
			cssMinify: "esbuild",
			// 内联小型 CSS 文件以减少网络请求
			inlineStylesheets: "auto",
			// 生产环境移除 console 和 debugger
			minify: "esbuild",
			rollupOptions: {
				onwarn(warning, warn) {
					if (
						warning.message.includes("is dynamically imported by") &&
						warning.message.includes("but also statically imported by")
					) {
						return;
					}
					warn(warning);
				},
			},
		},
		// 生产环境移除 console.log 和 debugger
		esbuildOptions: {
			drop:
				process.env.NODE_ENV === "production" ? ["console", "debugger"] : [],
		},
	},
});
