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
// The drawer displays at most five rows. Leave two more screens ready
// without creating forty image and text nodes during the opening animation.
const pageSize = 16;
let limit = $state(pageSize);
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
const visible = $derived(filtered.slice(0, limit));

onMount(() => {
	favorites = readFavorites(favoritesKey);
	const sync = (event: StorageEvent) => {
		if (event.key === favoritesKey || event.key === null) {
			favorites = readFavorites(favoritesKey);
			temporary = hasTemporaryFavorites(favoritesKey);
		}
	};
	window.addEventListener("storage", sync);
	return () => window.removeEventListener("storage", sync);
});

async function toggleFavorite(key: string, row: number) {
	const next = new Set(favorites);
	if (next.has(key)) next.delete(key);
	else next.add(key);
	favorites = next;
	temporary = !saveFavorites(favoritesKey, next);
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
	limit = pageSize;
	panel.scrollTop = 0;
}

// Search the entire approved queue, but mount covers only as the list scrolls.
function showMore() {
	if (limit < filtered.length && panel.scrollHeight - panel.scrollTop - panel.clientHeight < 320) {
		limit += pageSize;
	}
}

async function locate() {
	limit = Math.max(pageSize, currentIndex + 6);
	search = "";
	favoritesOnly = false;
	await tick();
	if (currentIndex === 0 && panel) {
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
			class="playlist-content" bind:this={panel} onscroll={showMore}
			role="list"
			aria-label={favoritesOnly ? "收藏的歌曲" : "歌单"}
		>
			{#each visible as { song, index, key }, row (index)}
				<TrackListItem
					{song}
					isCurrent={index === currentIndex}
					{isPlaying}
					isFavorite={favorites.has(key)}
					onFavorite={() => toggleFavorite(key, row)}
					onclick={() => onPlaySong(index)}
				/>
			{/each}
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
</style>
