<script lang="ts">
import Icon from "@iconify/svelte";
import { onMount, tick } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import { currentHeading } from "../../../scripts/reading-position";
import { outline, outlineVisibility, revealItem } from "./utils/outline";

import I18nKey from "../../../i18n/i18nKey";
import { i18n } from "../../../i18n/translation";
import { navigateToPage } from "../../../utils/navigation-utils";
import { panelManager } from "../../../utils/panel-manager.js";
import {
	checkIsHomePage,
	generateMobileTOC,
	generatePostItems,
	type PostItem,
	scrollToHeading as scrollToHeadingUtil,
} from "./hooks/useMobileTOC";
import type { TOCItem } from "./types/toc";

let tocItems: TOCItem[] = $state([]);
let postItems: PostItem[] = $state([]);
let activeId = $state("");
let query = $state("");
let rows = $derived(outline(tocItems));
const collapsed = new SvelteSet<number>();
let visible = $derived(outlineVisibility(rows, collapsed, query));

function toggleAll() {
	if (collapsed.size) collapsed.clear();
	else rows.forEach((row, i) => { if (row.branch) collapsed.add(i); });
}
let isHomePage = $state(false);

// 目录关闭时无需测量文章中每个标题的位置。
let headings: HTMLElement[] = [];
let frame = 0;

const togglePanel = async () => {
	if (document.getElementById("mobile-toc-switch")?.getAttribute("aria-expanded") !== "true") init();
	if (await panelManager.togglePanel("mobile-toc-panel")) updateActiveHeading(true);
};

const setPanelVisibility = async (show: boolean): Promise<void> => {
	await panelManager.togglePanel("mobile-toc-panel", show);
};

const scrollToHeading = (id: string) => {
	setPanelVisibility(false);
	scrollToHeadingUtil(id);
};

const navigateToPost = (url: string) => {
	setPanelVisibility(false);
	navigateToPage(url);
};

function updateActiveHeading(force = false) {
	const index = currentHeading(headings, 105);
	const current = headings[index]?.id ?? "";
	if (!force && activeId === current) return;
	activeId = current;
	if (query || index < 0) return;
	for (const parent of rows[index]?.parents ?? []) collapsed.delete(parent);
	tick().then(() => {
		const panel = document.querySelector<HTMLElement>("#mobile-toc-panel .toc-content");
		const active = panel?.querySelector<HTMLElement>(".toc-item.active");
		if (panel && active) revealItem(panel, active);
	});
}

function init() {
	query = "";
	collapsed.clear();
	isHomePage = checkIsHomePage();
	tocItems = isHomePage ? [] : generateMobileTOC();
	postItems = isHomePage ? generatePostItems() : [];
	headings = tocItems.flatMap(({ id }) => {
		const heading = document.getElementById(id);
		return heading ? [heading] : [];
	});
	updateActiveHeading();
}

onMount(() => {
	const trigger = document.getElementById("mobile-toc-switch");
	// 切页和解锁文章时只刷新已经打开的面板。
	window.mobileTOCInit = () => {
		if (trigger?.getAttribute("aria-expanded") === "true") init();
	};
	const closeFromKeyboard = (event: KeyboardEvent) => {
		if (event.key !== "Escape" || event.defaultPrevented || trigger?.getAttribute("aria-expanded") !== "true") return;
		event.preventDefault();
		void setPanelVisibility(false);
		trigger.focus({ preventScroll: true });
	};
	document.addEventListener("keydown", closeFromKeyboard);
	const schedule = () => {
		if (frame || trigger?.getAttribute("aria-expanded") !== "true") return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			updateActiveHeading();
		});
	};
	const reset = () => {
		headings = [];
		tocItems = [];
		postItems = [];
		if (trigger?.getAttribute("aria-expanded") === "true") void setPanelVisibility(false);
	};
	window.addEventListener("scroll", schedule, { passive: true });
	document.addEventListener("swup:visit:start", reset);
	return () => {
		delete window.mobileTOCInit;
		document.removeEventListener("keydown", closeFromKeyboard);
		document.removeEventListener("swup:visit:start", reset);
		window.removeEventListener("scroll", schedule);
		cancelAnimationFrame(frame);
	};
});

</script>

<button
	onclick={togglePanel}
	aria-label={i18n(I18nKey.tableOfContents)}
	aria-controls="mobile-toc-panel"
	aria-expanded="false"
	id="mobile-toc-switch"
	class="btn-plain scale-animation rounded-lg h-11 w-11 active:scale-90 lg:hidden! theme-switch-btn"
>
	<Icon icon="material-symbols:format-list-bulleted" class="text-[1.25rem]" />
</button>

<div
	id="mobile-toc-panel"
	inert
	class="float-panel float-panel-closed mobile-toc-panel absolute md:w-[20rem] w-[calc(100vw-2rem)] top-20 left-4 md:left-[unset] right-4 shadow-2xl rounded-2xl p-4"
>
	<div class="flex items-center justify-between mb-4">
		<h3 class="text-lg font-bold text-(--primary)">
			{isHomePage
				? i18n(I18nKey.postList)
				: i18n(I18nKey.tableOfContents)}
		</h3>
		<button
			onclick={togglePanel}
			aria-label="Close TOC"
			class="btn-plain rounded-lg h-8 w-8 active:scale-90 theme-switch-btn"
		>
			<Icon icon="material-symbols:close" class="text-[1rem]" />
		</button>
	</div>

	{#if isHomePage}
		{#if postItems.length === 0}
			<div class="text-center py-8 text-black/50 dark:text-white/50">
				<Icon
					icon="material-symbols:article-outline"
					class="text-2xl mb-2"
				/>
				<p>暂无文章</p>
			</div>
		{:else}
			<div class="post-content">
				{#each postItems as post}
					<button
						onclick={() => navigateToPost(post.url)}
						class="post-item"
					>
						<div class="post-title">
							{#if post.pinned}
								<Icon icon="mdi:pin" class="pinned-icon" />
							{/if}
							{post.title}
						</div>
						{#if post.category}
							<div class="post-category">{post.category}</div>
						{/if}
					</button>
				{/each}
			</div>
		{/if}
	{:else if tocItems.length === 0}
		<div class="text-center py-8 text-black/50 dark:text-white/50">
			<p>{i18n(I18nKey.tocEmpty)}</p>
		</div>
	{:else}
		<div class="flex items-center gap-2 mb-2">
			<input class="rounded-lg min-w-0 flex-1 h-10 px-3 text-sm bg-(--btn-plain-bg-hover)" type="search" aria-label="筛选章节" placeholder="筛选章节" bind:value={query} />
			{#if rows.some((row) => row.branch)}
				<button class="btn-plain rounded-lg px-2 h-10 text-sm" disabled={!!query} onclick={toggleAll}>{collapsed.size ? "全部展开" : "全部收起"}</button>
			{/if}
		</div>
		<div class="toc-content">
			{#if !visible.some(Boolean)}<p class="text-sm p-3 text-60">没有匹配的章节</p>{/if}
			{#each tocItems as item, i}
				<div class="toc-row" hidden={!visible[i]} style:padding-left={item.depth * .85 + "rem"}>
				{#if rows[i].branch}
					<button class="toc-branch" disabled={!!query}
						aria-label={"展开或收起 " + item.text} aria-expanded={!!query || !collapsed.has(i)}
						onclick={() => { if (!collapsed.delete(i)) collapsed.add(i); }}></button>
				{:else}
					<span style="width:1.85rem;flex:none"></span>
				{/if}
				<button
					onclick={() => scrollToHeading(item.id)}
					data-heading-id={item.id}
					class="toc-item level-{item.level}"
					class:active={activeId === item.id}
					aria-current={activeId === item.id ? "location" : undefined}
				>
					{#if item.depth === 0}
						<span class="badge">{item.badge}</span>
					{:else if item.depth === 1}
						<span class="dot-square"></span>
					{:else}
						<span class="dot-small"></span>
					{/if}
					<span class="toc-text">{item.text}</span>
				</button>
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.mobile-toc-panel {
		max-height: calc(100vh - 120px);
		overflow-y: auto;
		background: var(--card-bg) !important;
		border: 1px solid var(--line-color);
		backdrop-filter: blur(10px);
	}

	:global(.theme-switch-btn)::before {
		transition:
			transform 75ms ease-out,
			background-color 0ms !important;
	}

	.toc-content,
	.post-content {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.post-content {
		gap: 4px;
	}

	.toc-content {
		max-height: calc(100dvh - 17rem);
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.toc-item {
		min-width: 0;
		flex: 1;
		display: flex;
		align-items: center;
		width: 100%;
		text-align: left;
		padding: 8px 12px;
		border-radius: 8px;
		transition: all 0.2s ease;
		border: none;
		background: transparent;
		cursor: pointer;
		color: rgba(0, 0, 0, 0.75);
		font-size: 0.9rem;
		line-height: 1.4;
	}

	:global(.dark) .toc-item {
		color: rgba(255, 255, 255, 0.75);
	}

	.toc-item:hover {
		background: var(--btn-plain-bg-hover);
		color: var(--primary);
	}

	.toc-item.active {
		background: var(--btn-plain-bg-active);
		color: var(--primary);
		font-weight: 600;
		border-left: 3px solid var(--primary);
	}

	.toc-item.level-1 {
		font-weight: 600;
		font-size: 1rem;
		gap: 8px;
	}

	.toc-item.level-2 {
		gap: 6px;
	}

	.toc-item.level-3,
	.toc-item.level-4 {
		font-size: 0.85rem;
		gap: 6px;
	}

	.toc-item.level-4 {
		font-size: 0.8rem;
	}

	.toc-item.level-5,
	.toc-item.level-6 {
		font-size: 0.75rem;
		color: rgba(0, 0, 0, 0.5);
		gap: 6px;
	}

	:global(.dark) .toc-item.level-5,
	:global(.dark) .toc-item.level-6 {
		color: rgba(255, 255, 255, 0.5);
	}

	.badge {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 20px;
		height: 20px;
		padding: 0 4px;
		border-radius: 6px;
		background: var(--toc-badge-bg);
		color: var(--btn-content);
		font-size: 0.8rem;
		font-weight: 600;
		flex-shrink: 0;
		line-height: 1;
	}

	.dot-square {
		display: inline-block;
		width: 8px;
		height: 8px;
		border-radius: 2px;
		background: var(--toc-badge-bg);
		flex-shrink: 0;
	}

	.dot-small {
		display: inline-block;
		width: 6px;
		height: 6px;
		border-radius: 2px;
		background: rgba(0, 0, 0, 0.05);
		flex-shrink: 0;
	}

	:global(.dark) .dot-small {
		background: rgba(255, 255, 255, 0.1);
	}

	.toc-text {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex: 1;
	}

	.post-item {
		display: block;
		width: 100%;
		text-align: left;
		padding: 12px;
		border-radius: 8px;
		transition: all 0.2s ease;
		border: 1px solid var(--line-color);
		background: transparent;
		cursor: pointer;
	}

	.post-item:hover {
		background: var(--btn-plain-bg-hover);
		border-color: var(--primary);
		transform: translateY(-1px);
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
	}

	.post-title {
		font-size: 0.9rem;
		font-weight: 600;
		color: rgba(0, 0, 0, 0.75);
		margin-bottom: 4px;
		line-height: 1.4;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	:global(.dark) .post-title {
		color: rgba(255, 255, 255, 0.75);
	}

	.post-category {
		font-size: 0.75rem;
		color: rgba(0, 0, 0, 0.5);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	:global(.dark) .post-category {
		color: rgba(255, 255, 255, 0.5);
	}

	:global(.pinned-icon) {
		display: inline;
		color: var(--primary);
		font-size: 1.25rem;
		margin-right: 0.5rem;
		transform: translateY(-0.125rem);
		vertical-align: middle;
	}

	.post-item:hover .post-title {
		color: var(--primary);
	}

	.post-item:hover .post-category {
		color: rgba(0, 0, 0, 0.75);
	}

	:global(.dark) .post-item:hover .post-category {
		color: rgba(255, 255, 255, 0.75);
	}

	.mobile-toc-panel::-webkit-scrollbar {
		width: 4px;
	}

	.mobile-toc-panel::-webkit-scrollbar-track {
		background: transparent;
	}

	.mobile-toc-panel::-webkit-scrollbar-thumb {
		background: var(--line-color);
		border-radius: 2px;
	}

	.mobile-toc-panel::-webkit-scrollbar-thumb:hover {
		background: var(--text-color-25);
	}
</style>
