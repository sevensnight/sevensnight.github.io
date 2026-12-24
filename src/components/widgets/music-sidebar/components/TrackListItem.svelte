<script lang="ts">
import Icon from "@iconify/svelte";

import { DEFAULT_COVER_URL } from "@/components/widgets/music-player/constants";
import { resolveAssetUrl } from "@/utils/asset-url";
import type { Song } from "../../music-player/types";

interface Props {
	song: Song;
	position?: number;
	total?: number;
	isCurrent: boolean;
	isPlaying: boolean;
	isFavorite: boolean;
	onFavorite: () => void;
	onclick: () => void;
}

const { song, position, total, isCurrent, isPlaying, isFavorite, onFavorite, onclick }: Props = $props();
</script>

<div class="queue-row" role="listitem" aria-posinset={position} aria-setsize={total}>
	<button
		type="button"
		class="track-list-item"
		class:is-current={isCurrent}
		{onclick}
		aria-current={isCurrent ? "true" : undefined}
		aria-label={`播放 ${song.title} - ${song.artist}`}
	>
		<span class="cover-shell">
			<img
				src={resolveAssetUrl(song.cover || DEFAULT_COVER_URL)}
				onerror={(event) => {
					const image = event.currentTarget;
					if (image.getAttribute("src") !== DEFAULT_COVER_URL) image.src = DEFAULT_COVER_URL;
				}}
				alt=""
				loading="lazy"
				class="item-cover"
			/>
		</span>
		<span class="content">
			<span class="item-title" class:active={isCurrent}>{song.title}</span>
			<span class="item-artist" class:active={isCurrent}>{song.artist}</span>
		</span>
		{#if isCurrent && isPlaying}
			<Icon
				icon="material-symbols:graphic-eq-rounded"
				class="now-playing"
				style="color: var(--primary);"
			/>
		{/if}
	</button>
	<button
		type="button" class="track-favorite btn-plain"
		aria-label={`收藏 ${song.title} - ${song.artist}`}
		aria-pressed={isFavorite}
		title={isFavorite ? "取消收藏" : "收藏歌曲"}
		onclick={onFavorite}
	>
		<Icon icon={isFavorite ? "material-symbols:favorite-rounded" : "material-symbols:favorite-outline-rounded"} />
	</button>
</div>

<style>
	.queue-row {
		display: flex;
		flex: none;
		align-items: center;
		/* Reserve the taller of the cover or two single-line labels. */
		content-visibility: auto;
		contain-intrinsic-block-size: auto max(3rem, 2.125rem + 15px);
	}
	.track-favorite {
		display: grid;
		flex: none;
		place-items: center;
		width: 2.25rem;
		height: 2.25rem;
		border-radius: .65rem;
		font-size: 1.12rem;
		color: var(--content-meta);
	}
	.track-favorite[aria-pressed="true"],
	.track-favorite:hover {
		color: var(--primary);
	}
	.queue-row button:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: -2px;
	}
	.track-list-item {
		display: flex;
		flex: 1;
		min-width: 0;
		text-align: left;
		font-family: inherit;
		align-items: center;
		gap: 0.75rem;
		padding: 0.5rem;
		border-radius: 0.75rem;
		cursor: pointer;
		transition: background-color 180ms ease;
	}

	.track-list-item:hover {
		background: color-mix(
			in srgb,
			var(--btn-plain-bg-hover) 75%,
			transparent 25%
		);
	}

	.track-list-item.is-current {
		background: color-mix(
			in srgb,
			var(--btn-plain-bg) 80%,
			transparent 20%
		);
	}

	.cover-shell {
		position: relative;
		width: 2rem;
		height: 2rem;
		border-radius: 0.5rem;
		overflow: hidden;
		flex-shrink: 0;
		background: var(--btn-regular-bg);
	}

	.item-cover {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.content {
		flex: 1;
		min-width: 0;
	}

	.item-title {
		display: block;
		font-size: 0.75rem;
		font-weight: 700;
		color: var(--content-main);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		transition: color 180ms ease;
	}

	.track-list-item:hover .item-title,
	.item-title.active {
		color: var(--primary);
	}

	:global(.dark) .item-title {
		color: rgb(229 229 229);
	}

	.item-artist {
		display: block;
		font-size: 10px;
		color: var(--content-meta);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.item-artist.active,
	.item-title.active {
		color: var(--primary);
	}

	:global(.dark) .item-artist {
		color: rgb(163 163 163);
	}

	:global(.dark) .item-artist.active,
	:global(.dark) .item-title.active {
		color: var(--primary);
	}
</style>
