<script lang="ts">
import Icon from "@iconify/svelte";
import { onMount, tick, untrack } from "svelte";
import { favoritesKey, trackKey } from "@/stores/musicPlayerStore";
import AccordionDrawer from "../../common/AccordionDrawer.svelte";
import { hasTemporaryFavorites, readFavorites, saveFavorites } from "../../music-player/favorites";
import type { Song } from "../../music-player/types";
import TrackListItem from "./TrackListItem.svelte";

interface Props {
	playlist: Song[];
	currentIndex: number;
	isPlaying: boolean;
	show: boolean;
	onClose: () => void;
	onPlaySong: (index: number) => void;
}

const { playlist, currentIndex, isPlaying, show, onClose, onPlaySong }: Props =
	$props();
// Grow short queues in pages as before. For long queues keep just the rows
// around the viewport, including when restoring a track near the end.
const pageSize = 16;
let limit = $state(pageSize);
let offset = $state(0);
let stride = $state(0);
let capacity = $state(64);
let search = $state("");
let favorites = $state.raw<ReadonlySet<string>>(new Set());
let favoritesOnly = $state(false);
let temporary = $state(hasTemporaryFavorites(favoritesKey));
let panel: HTMLDivElement;
let filterButton: HTMLButtonElement;
// A progress update replaces the parent snapshot, but not the queue itself.
const queue = $derived(playlist);
const ready = $derived(show && queue.length > 0);
const indexed = $derived(queue.map((song, index) => ({
	song, index, key: trackKey(song), text: (song.title + " " + song.artist).toLowerCase(),
})));
const keyword = $derived(search.trim().toLowerCase());
// Always start with the approved queue. A stale favorite cannot reintroduce a removed track.
const collection = $derived(favoritesOnly ? indexed.filter(({ key }) => favorites.has(key)) : indexed);
const filtered = $derived(keyword ? collection.filter(({ text }) => text.includes(keyword)) : collection);
const count = $derived(Math.min(filtered.length, limit));
const start = $derived(Math.min(offset, Math.max(0, count - pageSize)));
const end = $derived(Math.min(count, start + capacity));
const visible = $derived(filtered.slice(start, end));

onMount(() => {
	favorites = readFavorites(favoritesKey);
	// The compact queue keeps its search and scroll position behind the full player.
	const syncLocal = () => {
		favorites = readFavorites(favoritesKey);
		temporary = hasTemporaryFavorites(favoritesKey);
	};
	const sync = (event: StorageEvent) => {
		if (event.key === favoritesKey || event.key === null) syncLocal();
	};
	window.addEventListener("storage", sync);
	window.addEventListener("music:favorites", syncLocal);
	return () => {
		window.removeEventListener("storage", sync);
		window.removeEventListener("music:favorites", syncLocal);
	};
});

async function toggleFavorite(key: string, row: number) {
	const next = new Set(favorites);
	if (next.has(key)) next.delete(key);
	else next.add(key);
	favorites = next;
	temporary = !saveFavorites(favoritesKey, next);
	window.dispatchEvent(new Event("music:favorites"));
	if (favoritesOnly) {
		await tick();
		if (!panel) return;
		// A removed row also removes its focus target. Keep keyboard users at
		// the same place, or return to the filter when the last result goes.
		const buttons = panel.querySelectorAll<HTMLButtonElement>(".track-favorite");
		const nextButton = buttons[Math.min(row, buttons.length - 1)] ?? filterButton;
		nextButton.focus({ preventScroll: true });
	}
}

function resetList() {
	offset = 0;
	limit = pageSize;
	panel.scrollTop = 0;
}

function measure() {
	const row = panel?.querySelector<HTMLElement>(".queue-row");
	const next = row?.nextElementSibling;
	if (!row || !next?.matches(".queue-row")) return;
	const step = next.getBoundingClientRect().top - row.getBoundingClientRect().top;
	if (step <= 0) return;
	stride = step;
	capacity = Math.max(64, Math.ceil(panel.clientHeight / step) + 2 * pageSize);
}

function trackSize(node: HTMLElement) {
	const observer = new ResizeObserver(() => {
		measure();
		showMore();
	});
	observer.observe(node);
	return { destroy: () => observer.disconnect() };
}

function showMore() {
	if (!panel?.isConnected) return;
	const { scrollHeight, scrollTop, clientHeight } = panel;
	if (limit < filtered.length && scrollHeight - scrollTop - clientHeight < 320) {
		limit += pageSize;
	}
	if (!stride || count <= capacity) {
		offset = 0;
		return;
	}
	const top = Math.floor(scrollTop / stride);
	const bottom = Math.ceil((scrollTop + clientHeight) / stride);
	if ((start && top < start + 5) || (end < count && bottom > end - 5)) {
		offset = Math.max(0, top - pageSize);
	}
}

async function locate() {
	search = "";
	favoritesOnly = false;
	await tick();
	if (!panel?.isConnected) return;
	measure();
	const padding = Math.max(6, Math.ceil(panel.clientHeight / (stride || 48) / 2) + 2);
	limit = Math.max(pageSize, currentIndex + padding + 1);
	offset = stride && limit > capacity ? Math.max(0, currentIndex - Math.max(pageSize, padding)) : 0;
	await tick();
	if (!panel?.isConnected) return;
	if (currentIndex === 0) {
		panel.scrollTop = 0;
		return;
	}
	const active = panel?.querySelector<HTMLElement>(".is-current");
	if (!active?.isConnected) return;
	panel.scrollTop += active.getBoundingClientRect().top - panel.getBoundingClientRect().top -
		(panel.clientHeight - active.offsetHeight) / 2;
}

$effect(() => {
	// Read the track only once on open. Never follow a progress tick or
	// a track change while the listener is browsing or searching.
	if (ready) untrack(() => void locate());
});
</script>

<AccordionDrawer {show} class="playlist-drawer">
	{#if show}
	<div class="playlist-shell">
		<div class="queue-search">
			<input aria-label="搜索歌单" type="search" placeholder={favoritesOnly ? "搜索收藏" : "搜索歌名或歌手"} bind:value={search} oninput={resetList} />
			<button
				type="button" class="btn-plain favorites-filter" bind:this={filterButton}
				aria-pressed={favoritesOnly} aria-label="只看收藏"
				title={favoritesOnly ? "显示全部歌曲" : "只看收藏"}
				onclick={() => { favoritesOnly = !favoritesOnly; resetList(); }}
			>
				<Icon icon={favoritesOnly ? "material-symbols:favorite-rounded" : "material-symbols:favorite-outline-rounded"} />
			</button>
			<button type="button" class="btn-plain rounded-lg h-9 px-2" onclick={locate} title="定位当前歌曲" aria-label="定位当前歌曲">
				{playlist.length ? (currentIndex + 1) : 0} / {playlist.length}
			</button>
		</div>
		{#if temporary}
			<p class="text-center text-xs text-60" role="status">浏览器无法保存，收藏仅在本页有效</p>
		{/if}
		{#if !filtered.length}
			<p class="p-3 text-center text-sm text-60" role="status">
				{favoritesOnly && !collection.length ? "还没有收藏，点歌曲旁的爱心即可收藏" : keyword ? "没有匹配的歌曲" : "暂无歌曲"}
			</p>
		{/if}
		<div
			class="playlist-content" bind:this={panel} use:trackSize onscroll={showMore}
			role="list"
			aria-label={favoritesOnly ? "收藏的歌曲" : "歌单"}
		>
			{#if start}<div class="gap" aria-hidden="true" style:height={start * stride + "px"}></div>{/if}
			{#each visible as { song, index, key }, row (index)}
				<TrackListItem
					{song}
					position={start + row + 1}
					total={filtered.length}
					isCurrent={index === currentIndex}
					{isPlaying}
					isFavorite={favorites.has(key)}
					onFavorite={() => toggleFavorite(key, row)}
					onclick={() => onPlaySong(index)}
				/>
			{/each}
			{#if end < count}<div class="gap" aria-hidden="true" style:height={(count - end) * stride + "px"}></div>{/if}
		</div>
	</div>
	{/if}
</AccordionDrawer>

<style>
	:global(.playlist-drawer) {
		margin-top: 0;
	}

	.playlist-shell {
		margin-top: 0.5rem;
		padding-top: 0.5rem;
		border-top: 1px solid
			color-mix(in srgb, var(--content-meta) 12%, transparent 88%);
	}

	.queue-search {
		display: flex;
		gap: .4rem;
		align-items: center;
		margin-bottom: .45rem;
		font-size: .83rem;
	}
	.queue-search input {
		flex: 1;
		min-width: 0;
		padding: .55rem .65rem;
		border-radius: .55rem;
		background: var(--btn-plain-bg-hover);
	}
	.favorites-filter {
		display: grid;
		place-items: center;
		width: 2.25rem;
		height: 2.25rem;
		border-radius: .55rem;
		font-size: 1.2rem;
	}
	.favorites-filter[aria-pressed="true"] {
		color: var(--primary);
		background: var(--btn-regular-bg);
	}
	.playlist-content {
		overscroll-behavior: contain;
		overflow-anchor: none;
		overflow-y: auto;
		max-height: min(15rem, 25dvh);
		padding-right: 0.25rem;
		padding-bottom: 0.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		scrollbar-width: none;
		-ms-overflow-style: none;
	}

	.playlist-content::-webkit-scrollbar {
		display: none;
	}
	.gap { flex: none; margin-bottom: -.25rem; pointer-events: none; }
</style>
