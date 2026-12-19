<script lang="ts">
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import Icon from "@iconify/svelte";
import { url } from "@utils/url-utils";
import { onMount, tick } from "svelte";
import { highlightResult } from "@/scripts/section-link";

import type { SearchResult } from "@/global";
import { createPagedSearch, recentQueries, type SearchPage } from "./pagefind";

type Mode = "desktop" | "mobile";
let mode = $state<Mode | null>(null);
let keyword = $state("");
let result = $state.raw<SearchResult[]>([]);
let status = $state("");
let query = $derived(keyword.trim());
let hoverOnly = $state(false);
let showPanel = $derived(!!mode && (!hoverOnly || !!query));
let recent = $state<string[]>([]);
let categories = $state<string[]>([]);
let category = $state("");
let order = $state("relevance");
let page = $state.raw<SearchPage>();
let more = $state(false);
const batch = 5;
const historyKey = "blog:recent-search";
let panel: HTMLDivElement;
let desktopButton: HTMLButtonElement;
let mobileButton: HTMLButtonElement;
let desktopInput: HTMLInputElement;
let mobileInput: HTMLInputElement;
function saveRecent(values: string[]) {
	recent = values;
	try {
		if (values.length) localStorage.setItem(historyKey, JSON.stringify(values));
		else localStorage.removeItem(historyKey);
	} catch { /* 仅在本次访问内保留 */ }
}

onMount(() => {
	try {
		recent = recentQueries(JSON.parse(localStorage.getItem(historyKey) ?? "[]"));
	} catch { /* 不可用或已损坏的记录 */ }
	const shortcut = (event: KeyboardEvent) => {
		if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k" ||
			event.isComposing || event.altKey || event.shiftKey ||
			document.querySelector("dialog[open], .fancybox__container")) return;
		event.preventDefault();
		openSearch(window.matchMedia("(min-width: 1280px)").matches ? "desktop" : "mobile");
	};
	document.addEventListener("keydown", shortcut);
	return () => document.removeEventListener("keydown", shortcut);
});

function choose(event: MouseEvent, href: string) {
	saveRecent(recentQueries(recent, query));
	if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
	highlightResult(href, query);
	// Swup delegates clicks to document. Keep the anchor mounted until it sees this event.
	setTimeout(() => {
		keyword = "";
		closeSearch();
	}, 0);
}

async function loadMore() {
	const current = page;
	if (!current || more) return;
	more = true;
	try {
		const next = await current.read(result.length, batch);
		if (current === page) result = [...result, ...next];
	} catch {
		if (current === page) status = i18n(I18nKey.searchError);
	} finally {
		if (current === page) more = false;
	}
}

async function openSearch(next: Mode, fromHover = false) {
	document.getElementById("navbar-wrapper")?.classList.remove("navbar-hidden");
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
	const links = Array.from(panel.querySelectorAll("a")).filter((link) => link.getClientRects().length);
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
const search = createPagedSearch(async () => {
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
	const filters = await api.filters();
	categories = Object.keys(filters.category ?? {});
	return api;
});

$effect(() => {
	result = [];
	page = undefined;
	more = false;
	status = "";
	if (panel) panel.scrollTop = 0;
	if (!mode || !query) return;

	const text = query;
	const options = { category, newest: order === "new" };
	const controller = new AbortController();
	const { signal } = controller;
	status = i18n(I18nKey.searchPending);
	const timer = setTimeout(async () => {
		try {
			const found = await search(text, signal, options);
			if (!found || signal.aborted) return;
			const matches = await found.read(0, batch);
			if (signal.aborted) return;
			page = found;
			result = matches;
			status = found.total
				? `${i18n(I18nKey.searchResults)} ${found.total}`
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

{#snippet section(hit: NonNullable<SearchResult["sub_results"]>[number])}
		<a href={hit.url} class="search-section" onclick={(event) => choose(event, hit.url)}>
			<Icon icon="material-symbols:subdirectory-arrow-right-rounded" class="shrink-0 text-(--primary)" />
			<span class="min-w-0"><strong class="block truncate text-75">{hit.title}</strong>
				<span class="block truncate text-60">{@html hit.excerpt}</span>
			</span>
		</a>
{/snippet}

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
			aria-keyshortcuts="Control+k Meta+k"
			title="搜索 (Ctrl / ⌘ K)"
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
			autocomplete="off"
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
			autocomplete="off"
			bind:this={mobileInput}
			placeholder={i18n(I18nKey.search)}
			aria-label={i18n(I18nKey.search)}
			bind:value={keyword}
			class="pl-10 absolute inset-0 text-sm bg-transparent text-black/80 dark:text-white/90"
		/>
	</div>
	{#if !query}
		{#if recent.length}
			<div class="flex items-center justify-between px-3 pt-2 text-sm text-75">
				<span>最近搜索</span>
				<button class="btn-plain rounded-md px-2 py-1" onclick={() => saveRecent([])}>清空</button>
			</div>
			<div class="flex flex-wrap gap-2 p-3">
				{#each recent as word}
					<button class="btn-regular rounded-lg px-3 py-1.5 text-sm break-all" onclick={() => {
						keyword = word;
						if (mode) openSearch(mode);
					}}>{word}</button>
				{/each}
			</div>
		{:else}
			<p class="px-3 py-2 text-sm text-60">搜索文章标题、章节或正文<span class="hidden lg:inline">　Ctrl / ⌘ K</span></p>
		{/if}
	{:else}
		<div class="search-filters">
			<span role="status" class="text-75 flex-1">{status}</span>
			{#if categories.length}
				<select aria-label="按分类筛选" bind:value={category}>
					<option value="">全部分类</option>
					{#each categories as name}<option value={name}>{name}</option>{/each}
				</select>
			{/if}
			<select aria-label="搜索结果排序" bind:value={order}>
				<option value="relevance">相关度</option>
				<option value="new">最新发布</option>
			</select>
		</div>
	{/if}
	{#each result as item (item.url)}
		{@const sections = item.sub_results?.filter(hit => hit.url.includes("#") && hit.title) ?? []}
		<div class="search-item">
			<a href={item.url} onclick={(event) => choose(event, item.url)}>
				<div class="font-bold text-90">{item.meta.title}</div>
				<div class="text-sm text-60 line-clamp-2">{@html item.excerpt}</div>
			</a>
			{#each sections.slice(0, 3) as hit}
				{@render section(hit)}
			{/each}
			{#if sections.length > 3}
				<details>
					<summary class="text-sm text-(--primary) cursor-pointer px-3 py-1.5">还有 {sections.length - 3} 个小节</summary>
					{#each sections.slice(3) as hit}
						{@render section(hit)}
					{/each}
				</details>
			{/if}
		</div>
	{/each}
	{#if page && result.length < page.total}
		<button class="btn-regular rounded-lg w-full text-sm py-2" disabled={more} onclick={loadMore}>
			{more ? "加载中…" : "加载更多"} · {result.length} / {page.total}
		</button>
	{/if}
</div>

<style>
	.search-panel {
		max-height: min(42rem, calc(100dvh - 6.5rem));
		overflow-y: auto;
		overscroll-behavior: contain;
		background: var(--float-panel-bg) !important;
	}
	.search-filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: .5rem;
		font-size: .83rem;
		padding: .5rem;
	}
	select {
		color: var(--btn-content);
		background: var(--btn-regular-bg);
		padding: .4rem;
		border-radius: .5rem;
		max-width: 42%;
	}
	.search-item { border-top: 1px solid var(--line-divider); padding: .3rem 0; }
	.search-item a { display: block; padding: .4rem .75rem; border-radius: .65rem; overflow-wrap: anywhere; }
	.search-item a:is(:hover, :focus-visible) { background: var(--btn-plain-bg-hover); }
	.search-item .search-section {
		display: flex;
		align-items: baseline;
		gap: .5rem;
		font-size: .84rem;
	}
	.search-item :global(mark) {
		background: var(--btn-regular-bg);
		color: var(--btn-content);
	}
	:global(.custom-md .search-hit) { background: var(--btn-regular-bg); border-radius: .45rem; }
	:global(:root::highlight(search-hit)) { background-color: #ffdf7c; color: #28211a; }
</style>
