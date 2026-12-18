<script lang="ts">
import Icon from "@iconify/svelte";

import NextButton from "../../music-player/atoms/NextButton.svelte";
import PlayButton from "../../music-player/atoms/PlayButton.svelte";
import PrevButton from "../../music-player/atoms/PrevButton.svelte";

interface Props {
	isPlaying: boolean;
	isLoading: boolean;
	isShuffled: boolean;
	repeatMode: number;
	onToggleMode?: () => void;
	onPrev: () => void;
	onNext: () => void;
	onTogglePlay: () => void;
	onTogglePlaylist: () => void;
	canSkip?: boolean;
	mode?: string;
	drawer?: "lyrics" | "queue" | null;
	onToggleLyrics?: () => void;
}

const {
	isPlaying,
	isLoading,
	isShuffled,
	repeatMode,
	onToggleMode,
	onPrev,
	onNext,
	onTogglePlay,
	onTogglePlaylist,
	canSkip = true,
	mode = "播放模式",
	drawer,
	onToggleLyrics,
}: Props = $props();

const repeatIcon = $derived(
	isShuffled
		? "material-symbols:shuffle-rounded"
		: repeatMode === 1
			? "material-symbols:repeat-one-rounded"
			: "material-symbols:repeat-rounded",
);

const modeActive = $derived(isShuffled || repeatMode > 0);
</script>

<div class="controls-row">
	<button
		class="icon-btn mode-btn"
		class:active-mode={modeActive}
		onclick={() => onToggleMode?.()}
		aria-label={"切换播放模式，当前" + mode}
		title={mode}
	>
		<Icon icon={repeatIcon} class="text-xl" />
	</button>
	<PrevButton onclick={onPrev} disabled={!canSkip} />
	<PlayButton {isPlaying} {isLoading} onclick={onTogglePlay} />
	<NextButton onclick={onNext} disabled={!canSkip} />
	{#if onToggleLyrics}
		<button class="icon-btn lyrics-btn" class:active-mode={drawer === "lyrics"} aria-label="同步歌词" title="同步歌词"
			aria-expanded={drawer === "lyrics"} onclick={onToggleLyrics}>词</button>
	{/if}
	<button
		class="icon-btn list-btn"
		class:active-mode={drawer === "queue"}
		onclick={onTogglePlaylist}
		aria-label="播放列表"
		title="播放列表"
		aria-expanded={drawer === undefined ? undefined : drawer === "queue"}
	>
		<Icon icon="material-symbols:queue-music-rounded" />
	</button>
</div>

<style>
	.controls-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.25rem;
		margin-top: 0.15rem;
		padding-inline: 0.125rem;
		flex-wrap: nowrap;
	}

	.icon-btn {
		width: 2rem;
		height: 2rem;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--content-main);
		transition:
			color 150ms ease,
			transform 150ms ease;
		flex: 0 0 auto;
	}

	.icon-btn:hover {
		color: var(--primary);
	}

	.icon-btn:active {
		transform: scale(0.96);
	}

	.mode-btn,
	.list-btn, .lyrics-btn {
		color: var(--content-meta);
	}

	.active-mode {
		color: var(--primary);
	}
	.lyrics-btn { font-size: 1rem; font-weight: 600; }
	.icon-btn:focus-visible { outline: 2px solid var(--primary); border-radius: .6rem; }
	.controls-row :global(button:disabled) { opacity: .45; cursor: default; }

	.controls-row :global(button) {
		flex-shrink: 0;
	}

	@media (width < 520px) {
		.controls-row {
			gap: 0.15rem;
			padding-inline: 0;
		}

		.controls-row :global(.btn-plain) {
			width: 2.25rem;
			height: 2.25rem;
			padding: 0;
			border-radius: 0.6rem;
			flex: 0 0 2.25rem;
		}

		.controls-row :global(.btn-regular) {
			width: 2.75rem;
			height: 2.75rem;
			flex: 0 0 2.75rem;
		}

		.icon-btn {
			width: 1.9rem;
			height: 1.9rem;
			flex: 0 0 1.9rem;
		}
	}
</style>
