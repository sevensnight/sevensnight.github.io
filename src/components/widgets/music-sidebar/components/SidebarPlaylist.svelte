<script lang="ts">
import { tick, untrack } from "svelte";
import AccordionDrawer from "../../common/AccordionDrawer.svelte";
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
let panel: HTMLDivElement;
// A progress update replaces the parent snapshot, but not the queue itself.
const queue = $derived(playlist);
const ready = $derived(show && queue.length > 0);
const indexed = $derived(queue.map((song, index) => ({
	song, index, text: (song.title + " " + song.artist).toLowerCase(),
})));
const keyword = $derived(search.trim().toLowerCase());
const filtered = $derived(keyword ? indexed.filter(({ text }) => text.includes(keyword)) : indexed);
const visible = $derived(filtered.slice(0, limit));

// Search the entire approved queue, but mount covers only as the list scrolls.
function showMore() {
	if (limit < filtered.length && panel.scrollHeight - panel.scrollTop - panel.clientHeight < 320) {
		limit += pageSize;
	}
}

async function locate() {
	limit = Math.max(pageSize, currentIndex + 6);
	search = "";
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
			<input aria-label="搜索歌单" type="search" placeholder="搜索歌名或歌手" bind:value={search} oninput={() => { limit = pageSize; panel.scrollTop = 0; }} />
			<button type="button" class="btn-plain rounded-lg h-9 px-2" onclick={locate} title="定位当前歌曲" aria-label="定位当前歌曲">
				{playlist.length ? (currentIndex + 1) : 0} / {playlist.length}
			</button>
		</div>
		{#if !filtered.length}
			<p class="p-3 text-center text-sm text-60">{keyword ? "没有匹配的歌曲" : "暂无歌曲"}</p>
		{/if}
		<div
			class="playlist-content" bind:this={panel} onscroll={showMore}
			role="listbox"
			aria-label="Playlist"
			aria-multiselectable="false"
		>
			{#each visible as { song, index } (index)}
				<TrackListItem
					{song}
					isCurrent={index === currentIndex}
					{isPlaying}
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
