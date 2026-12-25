import { unified } from "@astrojs/markdown-remark";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import svelte, { vitePreprocess } from "@astrojs/svelte";
import swup from "@swup/astro";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";
import expressiveCode from "astro-expressive-code";
import icon from "astro-icon";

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
import { codeOptions, markdownOptions } from "./src/plugins/markdown-pipeline.mjs";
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
		expressiveCode(codeOptions(expressiveCodeConfig)),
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
		processor: unified(markdownOptions({ expressiveCodeConfig, markdownConfig, permalinkConfig, siteConfig })),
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
