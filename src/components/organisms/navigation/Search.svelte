<script lang="ts">
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import Icon from "@iconify/svelte";
import { url } from "@utils/url-utils";
import { tick } from "svelte";

import type { SearchResult } from "@/global";
import { createSearch } from "./pagefind";

type Mode = "desktop" | "mobile";
let mode = $state<Mode | null>(null);
let keyword = $state("");
let result = $state.raw<SearchResult[]>([]);
let status = $state("");
let query = $derived(keyword.trim());
let showPanel = $derived(mode === "mobile" || (mode === "desktop" && !!query));
let panel: HTMLDivElement;
let desktopButton: HTMLButtonElement;
let mobileButton: HTMLButtonElement;
let desktopInput: HTMLInputElement;
let mobileInput: HTMLInputElement;
let hoverOnly = false;

async function openSearch(next: Mode, fromHover = false) {
	hoverOnly = fromHover;
	mode = next;
	await tick();
	if (mode === next) {
		(next === "desktop" ? desktopInput : mobileInput).focus({ preventScroll: true });
	}
}

function closeSearch(restoreFocus = false) {
	const button = mode === "desktop" ? desktopButton : mobileButton;
	mode = null;
	if (restoreFocus) button.focus({ preventScroll: true });
}

function handleKeys(event: KeyboardEvent) {
	if (event.isComposing || event.defaultPrevented) return;
	if (event.key === "Escape") {
		event.preventDefault();
		closeSearch(true);
		return;
	}
	if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
	const input = mode === "desktop" ? desktopInput : mobileInput;
	const links = Array.from(panel.querySelectorAll("a"));
	if (!links.length) return;
	if (event.key === "Enter" && event.target === input) {
		event.preventDefault();
		links[0].click();
		return;
	}
	if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
	const index = links.findIndex((link) => link === event.target);
	if (event.target !== input && index === -1) return;
	event.preventDefault();
	const next = index + (event.key === "ArrowDown" ? 1 : -1);
	if (next === -2) links[links.length - 1].focus();
	else (links[next] ?? input).focus();
}

// 搜索控件常驻导航栏。只在展开时监听外部事件，换页、跨断点或关闭后自动解绑。
$effect(() => {
	if (!mode) return;
	const controller = new AbortController();
	const { signal } = controller;
	const outside = ({ target }: Event) => {
		if (target instanceof Element && !target.closest("#search-container")) {
			closeSearch();
		}
	};
	document.addEventListener("click", outside, { signal });
	document.addEventListener("focusin", outside, { signal });
	document.addEventListener("keydown", handleKeys, { signal });
	document.addEventListener("swup:visit:start", () => closeSearch(), { signal });
	window.matchMedia("(min-width: 1280px)").addEventListener("change", () => closeSearch(), { signal });
	return () => controller.abort();
});

// 首次输入后再加载 Pagefind，多次输入共用同一初始化请求。
const search = createSearch(async () => {
	if (import.meta.env.DEV) {
		return {
			search: async () => ({
				results: [{ data: async () => ({
					url: url("/"),
					meta: { title: "Pagefind preview" },
					excerpt: "Run <mark>pnpm build</mark> and <mark>pnpm preview</mark> to search real posts.",
				}) }],
			}),
		};
	}
	const scriptUrl = url("/pagefind/pagefind.js");
	const api = await import(/* @vite-ignore */ scriptUrl);
	await api.options({ excerptLength: 20 });
	return api;
});

$effect(() => {
	result = [];
	status = "";
	if (!mode || !query) return;

	const text = query;
	const controller = new AbortController();
	const { signal } = controller;
	status = i18n(I18nKey.searchPending);
	const timer = setTimeout(async () => {
		try {
			const matches = await search(text, signal);
			if (signal.aborted) return;
			result = matches;
			status = matches.length
				? `${i18n(I18nKey.searchResults)} ${matches.length}`
				: i18n(I18nKey.searchNoResults);
		} catch (error) {
			if (signal.aborted) return;
			status = i18n(I18nKey.searchError);
			console.error("Search error:", error);
		}
	}, 250);
	// 防止较慢的旧请求覆盖新结果，或在关闭后重新打开面板。
	return () => {
		clearTimeout(timer);
		controller.abort();
	};
});
</script>

<div class="hidden lg:block relative w-11 h-11 shrink-0">
	<div
		role="group"
		class="flex transition-all items-center h-11 rounded-lg absolute right-0 top-0 shrink-0
			{mode === 'desktop'
				? 'w-48 bg-black/4 hover:bg-black/6 focus-within:bg-black/6 dark:bg-white/5 dark:hover:bg-white/10 dark:focus-within:bg-white/10'
				: 'w-11'}"
		onpointerenter={(event) => {
			if (event.pointerType === "mouse" && !mode && document.hasFocus() && document.activeElement === document.body) {
				openSearch("desktop", true);
			}
		}}
		onpointerleave={() => {
			if (hoverOnly && !keyword && mode === "desktop") closeSearch();
		}}
	>
		<button
			id="search-bar"
			bind:this={desktopButton}
			class="btn-plain rounded-lg h-11 w-11 shrink-0"
			aria-label={i18n(I18nKey.search)}
			aria-controls="search-input-desktop"
			aria-expanded={mode === "desktop"}
			onclick={() => openSearch("desktop")}
		>
			<Icon icon="material-symbols:search" class="text-[1.25rem]" />
		</button>
		<input
			id="search-input-desktop"
			bind:this={desktopInput}
			hidden={mode !== "desktop"}
			placeholder={i18n(I18nKey.search)}
			aria-label={i18n(I18nKey.search)}
			aria-controls="search-panel"
			bind:value={keyword}
			onpointerdown={() => (hoverOnly = false)}
			class="text-sm bg-transparent h-full min-w-0 w-36 text-black/80 dark:text-white/90"
		/>
	</div>
</div>

<button
	bind:this={mobileButton}
	onclick={() => mode === "mobile" ? closeSearch() : openSearch("mobile")}
	aria-label={i18n(I18nKey.search)}
	aria-expanded={mode === "mobile"}
	aria-controls="search-panel"
	id="search-switch"
	class="btn-plain scale-animation lg:hidden! rounded-lg w-11 h-11 active:scale-90"
>
	<Icon icon="material-symbols:search" class="text-[1.25rem]"></Icon>
</button>

<div
	id="search-panel"
	bind:this={panel}
	inert={!showPanel}
	class:float-panel-closed={!showPanel}
	class="float-panel absolute md:w-120 top-20 left-4 md:left-[unset] right-4 z-50 search-panel shadow-2xl rounded-2xl p-2"
>
	<div
		id="search-bar-inside"
		class="flex relative lg:hidden transition-all items-center h-11 rounded-xl
			bg-black/4 hover:bg-black/6 focus-within:bg-black/6
			dark:bg-white/5 dark:hover:bg-white/10 dark:focus-within:bg-white/10"
	>
		<Icon
			icon="material-symbols:search"
			class="absolute text-[1.25rem] pointer-events-none ml-3 transition my-auto text-black/30 dark:text-white/30"
		></Icon>
		<input
			id="search-input-mobile"
			bind:this={mobileInput}
			placeholder={i18n(I18nKey.search)}
			aria-label={i18n(I18nKey.search)}
			bind:value={keyword}
			class="pl-10 absolute inset-0 text-sm bg-transparent text-black/80 dark:text-white/90"
		/>
	</div>
	<p role="status" class={result.length || !status ? "sr-only" : "px-3 py-2 text-sm text-75"}>{status}</p>
	{#each result as item}
		<a
			href={item.url}
			onclick={(event) => {
				if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
				keyword = "";
				closeSearch();
			}}
			class="transition first-of-type:mt-2 lg:first-of-type:mt-0 group block
				rounded-xl text-lg px-3 py-2 hover:bg-(--btn-plain-bg-hover) active:bg-(--btn-plain-bg-active)"
		>
			<div class="transition text-90 inline-flex font-bold group-hover:text-(--primary)">
				{item.meta.title}<Icon
					icon="fa7-solid:chevron-right"
					class="transition text-[0.75rem] translate-x-1 my-auto text-(--primary)"
				></Icon>
			</div>
			<div class="transition text-sm text-50">
				{@html item.excerpt}
			</div>
		</a>
	{/each}
</div>

<style>
	.search-panel {
		max-height: calc(100vh - 100px);
		overflow-y: auto;
	}
</style>
