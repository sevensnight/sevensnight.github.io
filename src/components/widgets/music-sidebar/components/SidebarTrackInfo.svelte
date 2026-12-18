<script lang="ts">
import Icon from "@iconify/svelte";

import type { Song } from "../../music-player/types";

interface Props {
	currentSong: Song;
	currentTime: number;
	duration: number;
	volume: number;
	isMuted: boolean;
	onToggleMute: () => void;
	onSetVolume: (volume: number) => void;
}

const {
	currentSong,
	currentTime,
	duration,
	volume,
	isMuted,
	onToggleMute,
	onSetVolume,
}: Props = $props();

const currentTimeLabel = $derived(
	`${Math.floor(currentTime / 60)}:${String(Math.floor(currentTime % 60)).padStart(2, "0")}`,
);

const durationLabel = $derived(
	`${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, "0")}`,
);

const volumePercent = $derived(
	isMuted ? 0 : Math.max(0, Math.min(100, volume * 100)),
);

let isVolumeDragging = false;

function handleVolumePointer(event: PointerEvent) {
	const el = event.currentTarget as HTMLElement | null;
	if (!el) {
		return;
	}
	isVolumeDragging = true;
	const rect = el.getBoundingClientRect();
	const percent = (event.clientX - rect.left) / rect.width;
	const nextVolume = Math.max(0, Math.min(1, percent));
	onSetVolume(nextVolume);
	el.setPointerCapture(event.pointerId);
}

function handleVolumeMove(event: PointerEvent) {
	if (!isVolumeDragging) {
		return;
	}
	handleVolumePointer(event);
}

function handleVolumeEnd() {
	isVolumeDragging = false;
}

function handleVolumeKeyDown(event: KeyboardEvent) {
	if (event.key === "Home" || event.key === "End") {
		event.preventDefault();
		onSetVolume(event.key === "Home" ? 0 : 1);
	} else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
		event.preventDefault();
		onSetVolume(Math.max(0, volume - 0.05));
	} else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
		event.preventDefault();
		onSetVolume(Math.min(1, volume + 0.05));
	} else if (["Enter", " ", "m", "M"].includes(event.key)) {
		event.preventDefault();
		onToggleMute();
	}
}
</script>

<div class="flex flex-col min-w-0 flex-1 overflow-hidden">
	<div class="title-row">
		{#if currentSong.officialUrl}
			<a class="title-text song-link" href={currentSong.officialUrl}
				title={"在网易云音乐打开《" + currentSong.title + "》"}
				aria-label={"在网易云音乐打开《" + currentSong.title + "》"}
				target="_blank" rel="noopener noreferrer" data-no-swup>
				<span class="truncate">{currentSong.title}</span>
				<Icon icon="material-symbols:open-in-new-rounded" aria-hidden="true" />
			</a>
		{:else}
			<span class="title-text truncate" title={currentSong.title}>{currentSong.title}</span>
		{/if}
	</div>
	<div class="artist-row">
		<span class="artist-text truncate" title={currentSong.artist}>{currentSong.artist}</span>
	</div>
	<div class="meta-row">
		<div class="time-label">
			<span>{currentTimeLabel}</span>
			<span class="divider">/</span>
			<span>{durationLabel}</span>
		</div>

		<div class="volume-wrap">
			<button
				type="button"
				class="volume-btn"
				onclick={onToggleMute}
				aria-label={isMuted ? "恢复音量" : "静音"}
				title={isMuted ? "恢复音量" : "静音"}
			>
				<Icon
					icon={isMuted || volume === 0
						? "material-symbols:volume-off-rounded"
						: "material-symbols:volume-up-rounded"}
					class="text-base"
				/>
			</button>

			<div
				class="volume-slider"
				onpointerdown={handleVolumePointer}
				onpointermove={handleVolumeMove}
				onpointerup={handleVolumeEnd}
				onpointercancel={handleVolumeEnd}
				onkeydown={handleVolumeKeyDown}
				role="slider"
				tabindex="0"
				aria-label="音量"
				aria-valuetext={Math.round(volumePercent) + "%"}
				aria-valuemin="0"
				aria-valuemax="100"
				aria-valuenow={volumePercent}
			>
				<div
					class="volume-fill"
					style={`width: ${volumePercent}%`}
				></div>
			</div>
		</div>
	</div>
</div>

<style>
	.title-row {
		margin-bottom: 0.06rem;
	}

	.title-text {
		display: block;
		font-weight: 600;
		color: var(--content-main);
		line-height: 1.1;
	}

	:global(.dark) .title-text {
		color: rgb(245 245 245);
	}

	.song-link {
		display: inline-flex;
		align-items: center;
		gap: .3em;
		max-width: 100%;
		vertical-align: middle;
	}

	.song-link :global(svg) {
		flex: none;
		width: .96em;
		height: .96em;
		color: var(--content-meta);
	}

	.song-link:is(:hover, :focus-visible),
	.song-link:is(:hover, :focus-visible) :global(svg) {
		color: var(--primary);
	}

	.artist-text {
		font-size: 0.75rem;
		color: var(--content-meta);
		display: block;
	}

	.artist-row {
		margin-bottom: 0.36rem;
	}

	.meta-row {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		min-width: 0;
		justify-content: space-between;
	}

	.time-label {
		display: flex;
		align-items: center;
		gap: 0.2rem;
		font-size: 0.75rem;
		font-family: inherit;
		color: var(--content-meta);
		white-space: nowrap;
		flex-shrink: 0;
	}

	.divider {
		opacity: 0.6;
	}

	.volume-wrap {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		min-width: 0;
		justify-content: flex-end;
		margin-left: auto;
	}

	.volume-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.5rem;
		height: 1.5rem;
		border-radius: 0.375rem;
		color: var(--content-meta);
		transition: color 150ms ease;
	}

	.volume-btn:hover {
		color: var(--primary);
	}

	.volume-slider {
		touch-action: none;
		position: relative;
		width: 4rem;
		height: 0.25rem;
		border-radius: 9999px;
		background: color-mix(
			in srgb,
			var(--btn-regular-bg) 80%,
			var(--content-meta) 20%
		);
		overflow: visible;
		cursor: pointer;
		flex-shrink: 0;
		transition: height 150ms ease;
	}

	.volume-slider:hover,
	.volume-slider:focus-visible {
		height: 0.375rem;
	}

	.volume-slider::before {
		content: "";
		position: absolute;
		inset: -.7rem 0;
	}

	.volume-fill {
		height: 100%;
		background: var(--primary);
		border-radius: inherit;
		transition: width 100ms linear;
	}

	.volume-slider:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: 2px;
	}

	@media (width < 520px) {
		.artist-row {
			margin-bottom: 0.28rem;
		}

		.meta-row {
			gap: 0.4rem;
		}

		.time-label {
			font-size: 0.625rem;
		}

		.volume-wrap {
			gap: 0.25rem;
		}

		.volume-btn {
			width: 1.25rem;
			height: 1.25rem;
		}

		.volume-slider {
			width: 3.2rem;
		}
	}
</style>
