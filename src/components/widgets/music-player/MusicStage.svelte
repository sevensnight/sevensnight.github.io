<script lang="ts">
import Icon from "@iconify/svelte";
import { onMount, tick } from "svelte";
import { musicPlayerStore as player, type MusicPlayerState } from "@/stores/musicPlayerStore";
import { resolveAssetUrl } from "@/utils/asset-url";
import SidebarControls from "../music-sidebar/components/SidebarControls.svelte";
import SidebarPlaylist from "../music-sidebar/components/SidebarPlaylist.svelte";
import SidebarProgress from "../music-sidebar/components/SidebarProgress.svelte";
import SidebarTrackInfo from "../music-sidebar/components/SidebarTrackInfo.svelte";
import { DEFAULT_COVER_URL } from "./constants";
import Lyrics from "./Lyrics.svelte";

const { state: playback, mode, onClose }: {
	state: MusicPlayerState;
	mode: string;
	onClose: () => void;
} = $props();

let dialog: HTMLDialogElement;
let drawerButton: HTMLButtonElement;
let queue = $state(false);
let quiet = $state(false);
let full = $state(false);
let ownsFullscreen = false;
let notice = $state("");
let noticeTimer: ReturnType<typeof setTimeout>;
const canExpand = document.fullscreenEnabled && !document.fullscreenElement;
const cover = $derived.by(() => {
	const url = resolveAssetUrl(playback.currentSong.cover) || DEFAULT_COVER_URL;
	if (!/^https:\/\/[^/]+\.music\.126\.net\//i.test(url)) return url;
	return url.replace("?param=160y160", "?param=720y720");
});
let missing = $state("");

function notify(text: string) {
	notice = text;
	clearTimeout(noticeTimer);
	noticeTimer = setTimeout(() => notice = "", 1800);
}

// Quantize a thumbnail once per cover. Never read a canvas in the playback loop.
function sample(image: HTMLImageElement) {
	if (!image.isConnected || !image.crossOrigin) return;
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 16;
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	try {
		ctx.drawImage(image, 0, 0, 16, 16);
		const pixels = ctx.getImageData(0, 0, 16, 16).data;
		const bins = new Float32Array(512);
		let score = 0;
		let accent = "";
		for (let i = 0; i < pixels.length; i += 4) {
			const r = pixels[i];
			const g = pixels[i + 1];
			const b = pixels[i + 2];
			const chroma = Math.max(r, g, b) - Math.min(r, g, b);
			if (pixels[i + 3] < 128 || chroma < 14) continue;
			const bin = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
			bins[bin] += chroma;
			if (bins[bin] > score) {
				score = bins[bin];
				accent = `rgb(${r} ${g} ${b})`;
			}
		}
		dialog.style.setProperty("--cover-tone", accent);
	} catch {
		dialog.style.removeProperty("--cover-tone");
	}
}

function fallback(image: HTMLImageElement) {
	if (!image.isConnected) return;
	dialog.style.removeProperty("--cover-tone");
	if (image.crossOrigin && image.getAttribute("src") !== DEFAULT_COVER_URL) {
		// Some CDNs permit displaying a cover but not reading its pixels.
		image.removeAttribute("crossorigin");
		image.src = cover;
	} else if (image.getAttribute("src") !== DEFAULT_COVER_URL) {
		missing = cover;
		image.src = DEFAULT_COVER_URL;
	} else image.hidden = true;
}

async function fullscreen() {
	try {
		if (ownsFullscreen) await document.exitFullscreen();
		else {
			await document.documentElement.requestFullscreen();
			ownsFullscreen = true;
			if (!dialog?.open) await document.exitFullscreen();
		}
	} catch {
		notify("浏览器未能切换全屏");
	}
}

async function toggleQueue() {
	queue = !queue;
	await tick();
	if (queue) drawerButton.focus({ preventScroll: true });
	else dialog?.querySelector<HTMLButtonElement>(".list-btn")?.focus({ preventScroll: true });
}

function dismiss(event: Event) {
	if (queue || quiet) {
		event.preventDefault();
		if (queue) void toggleQueue();
		quiet = false;
	}
}

onMount(() => {
	const scope = new AbortController();
	const { signal } = scope;
	dialog.showModal();
	dialog.addEventListener("click", (event) => {
		if (queue || !(event.target instanceof Element)) return;
		if (!event.target.closest("a,button,input,[role=slider],.lyric-lines,.volume-wrap")) quiet = !quiet;
	}, { signal });
	document.addEventListener("fullscreenchange", () => {
		full = !!document.fullscreenElement;
		if (!full) ownsFullscreen = false;
	}, { signal });
	document.addEventListener("swup:willReplaceContent", () => dialog.close(), { signal });
	return () => {
		scope.abort();
		clearTimeout(noticeTimer);
		if (ownsFullscreen && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
		if (dialog?.open) dialog.close();
	};
});
</script>

<dialog class="music-stage" bind:this={dialog} oncancel={dismiss} onclose={onClose} aria-label="沉浸播放器">
	<div class="stage-body" class:quiet inert={queue}>
		<header>
			<button type="button" aria-label="收起沉浸播放器" title="收起沉浸播放器" onclick={() => dialog.close()}>
				<Icon icon="material-symbols:keyboard-arrow-down-rounded" />
			</button>
			<span>{playback.isPlaying ? "正在播放" : "当前曲目"}</span>
			<div class="actions">
				<button type="button" aria-label={quiet ? "显示控制栏" : "隐藏控制栏"} title={quiet ? "显示控制栏" : "隐藏控制栏"}
					aria-pressed={quiet} onclick={() => quiet = !quiet}>
					<Icon icon={quiet ? "material-symbols:visibility-rounded" : "material-symbols:visibility-off-rounded"} />
				</button>
				{#if canExpand}
					<button type="button" aria-label={full ? "退出全屏" : "全屏"} title={full ? "退出全屏" : "全屏"} onclick={fullscreen}>
						<Icon icon={full ? "material-symbols:fullscreen-exit-rounded" : "material-symbols:fullscreen-rounded"} />
					</button>
				{/if}
			</div>
		</header>
		<div class="stage-main">
			<div class="sleeve">
				{#key cover}
					<div class="jacket" class:record={cover === DEFAULT_COVER_URL || missing === cover}>
						<img crossorigin="anonymous" src={cover} alt={playback.currentSong.title + " 封面"} decoding="async"
							referrerpolicy="no-referrer" onload={e => {
								if (e.currentTarget.getAttribute("src") !== DEFAULT_COVER_URL) missing = "";
								sample(e.currentTarget);
							}} onerror={e => fallback(e.currentTarget)} />
					</div>
				{/key}
			</div>
			<span class="sr-only" aria-live="polite">{playback.currentSong.title} {playback.currentSong.artist}</span>
			<div class="song-info" inert={quiet}>
				<SidebarTrackInfo currentSong={playback.currentSong} currentTime={playback.currentTime} duration={playback.duration}
					volume={playback.volume} isMuted={playback.isMuted} onToggleMute={() => player.toggleMute()} onSetVolume={n => player.setVolume(n)} />
			</div>
			<div class="transport" inert={quiet}>
				<SidebarProgress currentTime={playback.currentTime} duration={playback.duration} onSeek={n => player.seek(n)} />
				<SidebarControls isPlaying={playback.isPlaying || playback.willAutoPlay} isLoading={playback.isLoading && !playback.currentSong.url}
					isShuffled={playback.isShuffled} repeatMode={playback.isRepeating} canSkip={playback.playlist.length > 1}
					{mode} drawer={queue ? "queue" : null} onToggleMode={() => { player.toggleMode(); notify(mode); }}
					onPrev={() => player.prev()} onNext={() => player.next()} onTogglePlay={() => player.toggle()}
					onTogglePlaylist={toggleQueue} />
			</div>
			<div class="words">
				<Lyrics source={playback.currentSong.lyrics ?? ""} time={playback.currentTime} onSeek={n => player.seek(n)} large />
			</div>
		</div>
		{#if playback.showError || notice}
			<div class="stage-notice" role="status">{playback.showError ? playback.errorMessage : notice}</div>
		{/if}
	</div>
	{#if queue}
		<button class="scrim" tabindex="-1" aria-label="收起歌单" onclick={toggleQueue}></button>
		<aside aria-label="播放列表">
			<div class="queue-heading">
				<h2>播放列表</h2>
				<button type="button" class="btn-plain" aria-label="关闭播放列表" onclick={toggleQueue} bind:this={drawerButton}>
					<Icon icon="material-symbols:close-rounded" />
				</button>
			</div>
			<SidebarPlaylist playlist={playback.playlist} currentIndex={playback.currentIndex} isPlaying={playback.isPlaying}
				show={true} onClose={toggleQueue} onPlaySong={n => player.playIndex(n)} />
		</aside>
	{/if}
</dialog>

<style>
	:global(html:has(.music-stage[open])) { overflow: hidden; }
	.music-stage {
		position: fixed;
		inset: 0;
		padding: 0;
		margin: 0;
		width: 100%;
		height: 100dvh;
		max-width: none;
		max-height: none;
		border: 0;
		overflow: hidden;
		overscroll-behavior: contain;
		color: white;
		background: #101421;
		--tint: var(--cover-tone, var(--primary));
	}
	.music-stage::backdrop { background: #101421; }
	.stage-body {
		--content-main: white;
		--content-meta: #ffffffbd;
		--btn-regular-bg: #ffffff40;
		--btn-plain-bg-hover: #ffffff18;
		--btn-content: white;
		--card-bg: #101421;
		height: 100%;
		padding: max(.8rem, env(safe-area-inset-top)) max(5vw, env(safe-area-inset-right))
			max(1rem, env(safe-area-inset-bottom)) max(5vw, env(safe-area-inset-left));
		display: grid;
		grid-template-rows: auto 1fr;
		background:
			radial-gradient(ellipse 85% 110% at 12% 6%, color-mix(in srgb, var(--tint) 48%, transparent), transparent 86%),
			radial-gradient(ellipse 88% 108% at 93% 96%, color-mix(in srgb, var(--tint) 28%, transparent), transparent 76%),
			#0d1120;
	}
	header, .actions, .queue-heading { display: flex; align-items: center; }
	header { gap: .6rem; font-size: .95rem; color: #ffffffc9; }
	.actions { margin-left: auto; gap: .3rem; }
	header button, .queue-heading button {
		display: grid;
		place-items: center;
		width: 2.7rem;
		height: 2.7rem;
		font-size: 1.55rem;
		border-radius: 50%;
	}
	header button:hover { background: #ffffff20; color: white; }
	.stage-main {
		--primary: white;
		align-self: center;
		justify-self: center;
		display: grid;
		grid-template-columns: minmax(0, .88fr) minmax(0, 1.15fr);
		grid-template-rows: minmax(0, 1fr) auto auto;
		column-gap: clamp(2rem, 7vw, 9rem);
		width: min(100%, 74rem);
		height: min(78dvh, 48rem);
		min-height: 0;
	}
	.sleeve {
		min-height: 0;
		display: grid;
		place-items: end center;
		container-type: size;
		padding-bottom: clamp(1rem, 3dvh, 2rem);
	}
	.jacket {
		display: grid;
		place-items: center;
		width: min(100cqw, 100cqh);
		aspect-ratio: 1;
		border-radius: clamp(.9rem, 2.1vw, 1.65rem);
		box-shadow: 0 1.6rem 3.8rem #07091250;
	}
	.jacket img { width: 100%; height: 100%; border-radius: inherit; object-fit: cover; }
	.record {
		border-radius: 50%;
		background: radial-gradient(circle, #192136 18%, #0008 18.4%, transparent 19%),
			repeating-radial-gradient(circle, #0001 0px 2px, #ffffff0c 2.5px 3.5px),
			conic-gradient(from 18deg, #121727, #3c4962 16%, #0b101d 28% 50%, #344056 65%, #0c101d 77%, #121727);
		box-shadow: inset 0 0 0 2px #ffffff19, inset 0 0 0 8px #0a0f1c, 0 1.35rem 3rem #07091250;
	}
	.record img { width: 24%; height: auto; aspect-ratio: 1; }
	.song-info, .transport { min-width: 0; }
	.song-info :global(.title-text) { font-size: clamp(1.3rem, 2.4vw, 2.2rem); line-height: 1.35; }
	.song-info :global(.artist-text) { font-size: clamp(.95rem, 1.3vw, 1.2rem); }
	.song-info :global(.meta-row) { margin-top: .45rem; }
	.song-info :global(.time-label) { font-size: .91rem; font-variant-numeric: tabular-nums; }
	.song-info :global(.volume-slider) { width: clamp(3rem, 8vw, 6rem); }
	.transport :global(.controls-row) { margin-top: .6rem; }
	.transport :global(.controls-row button) { color: white; width: 2.7rem; height: 2.7rem; font-size: 1.55rem; }
	.transport :global(.controls-row .btn-regular) {
		background: white;
		color: #151829;
		width: 3.55rem;
		height: 3.55rem;
	}
	.transport :global(.controls-row svg) { font-size: 1.55rem; }
	.transport :global(.controls-row .btn-regular svg) { font-size: 1.95rem; }
	.transport :global(.active-mode) { background: #ffffff21; border-radius: .85rem; }
	.words {
		grid-area: 1 / 2 / 4 / 3;
		position: relative;
		min-width: 0;
		min-height: 0;
		display: grid;
		align-items: center;
		grid-template-rows: minmax(0, 1fr);
		container-type: size;
	}
	.words :global(.lyrics-status) { font-size: 1.1rem; }
	.words :global(.lyrics-status button) { color: white; }
	.quiet header:not(:hover, :focus-within) { opacity: .13; }
	.quiet .transport, .quiet :global(.meta-row) { opacity: 0; pointer-events: none; }
	.stage-notice {
		position: absolute;
		left: 50%;
		top: 1.5rem;
		transform: translateX(-50%);
		background: #070912e0;
		border-radius: 1.2rem;
		padding: .45rem 1.1rem;
	}
	.scrim { position: absolute; inset: 0; background: #0306126b; }
	aside {
		position: absolute;
		right: 0;
		top: 0;
		height: 100%;
		width: min(95vw, 26rem);
		padding: max(1rem, env(safe-area-inset-top)) 1rem max(1rem, env(safe-area-inset-bottom));
		background: var(--card-bg);
		color: var(--content-main);
		border-radius: 1.5rem 0 0 1.5rem;
		overflow: auto;
	}
	.queue-heading { justify-content: space-between; font-size: 1.2rem; }
	aside :global(.playlist-content) { max-height: calc(100dvh - 11rem - env(safe-area-inset-bottom) - env(safe-area-inset-top)); }
	@media (orientation: portrait), (width < 620px) and (height >= 520px) {
		.stage-main {
			grid-template-columns: 100%;
			grid-template-rows: 28% auto 1fr auto;
			height: 100%;
			padding-top: 1dvh;
			width: min(100%, 30rem);
		}
		.sleeve { padding-bottom: 1.8dvh; }
		.words { grid-area: 3 / 1; margin-block: 1dvh; }
		.song-info :global(.title-row), .song-info :global(.artist-row) { text-align: center; }
		.song-info :global(.meta-row) { margin-top: 0; }
		.transport :global(.controls-row) { margin-top: .15rem; }
	}
	@media (height < 530px) and (orientation: landscape) {
		.stage-body { padding: .4rem 4vw .7rem; }
		.stage-main { height: 100%; column-gap: 4vw; grid-template-columns: minmax(14rem, .9fr) 1fr; }
		.sleeve { padding-bottom: .65rem; }
		.song-info :global(.title-text) { font-size: 1.15rem; }
		.song-info :global(.meta-row), .transport :global(.controls-row) { margin-top: 0; }
		.transport :global(.controls-row .btn-regular) { width: 2.65rem; height: 2.65rem; }
	}
	@media (prefers-reduced-motion: no-preference) {
		header, .transport, .song-info :global(.meta-row) { transition: opacity 160ms; }
		aside { animation: slide-in .18s ease-out; }
		@keyframes slide-in { from { transform: translateX(2rem); opacity: .4; } }
	}
</style>
