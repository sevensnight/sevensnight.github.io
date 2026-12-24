<script lang="ts">
import Icon from "@iconify/svelte";
import { onMount } from "svelte";
import { musicPlayerConfig } from "@/config";
import { musicPlayerStore } from "@/stores/musicPlayerStore";
import SidebarControls from "../music-sidebar/components/SidebarControls.svelte";
import SidebarCover from "../music-sidebar/components/SidebarCover.svelte";
import SidebarPlaylist from "../music-sidebar/components/SidebarPlaylist.svelte";
import SidebarProgress from "../music-sidebar/components/SidebarProgress.svelte";
import SidebarTrackInfo from "../music-sidebar/components/SidebarTrackInfo.svelte";

let state = $state.raw(musicPlayerStore.getState());
const officialId = !musicPlayerConfig.freeOnly && musicPlayerConfig.mode === "meting" && musicPlayerConfig.server === "netease" &&
	musicPlayerConfig.type === "playlist" && /^\d+$/.test(musicPlayerConfig.id) ? musicPlayerConfig.id : null;
let showOfficial = $state(false);
let drawer = $state<"queue" | "lyrics" | null>(null);
let mode = $derived(state.isShuffled ? "随机播放" : ["顺序播放", "单曲循环", "列表循环"][state.isRepeating]);
let announcement = $state("");
let announcementTimer: ReturnType<typeof setTimeout>;
let Stage = $state.raw<typeof import("./MusicStage.svelte").default>();
let immersive = $state(false);
let opening = $state(false);

async function openStage() {
	if (opening) return;
	opening = true;
	try {
		Stage ??= (await import("./MusicStage.svelte")).default;
		immersive = true;
	} catch {
		announcement = "加载失败，请重试";
		clearTimeout(announcementTimer);
		announcementTimer = setTimeout(() => announcement = "", 2500);
	} finally {
		opening = false;
	}
}

function changeMode() {
	musicPlayerStore.toggleMode();
	announcement = mode;
	clearTimeout(announcementTimer);
	announcementTimer = setTimeout(() => announcement = "", 1500);
}

function onEscape(event: KeyboardEvent) {
	if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open],.fancybox__container,#search-panel:not([inert]),.floating-toc-panel.show")) return;
	if (event.target instanceof HTMLInputElement && event.target.type === "search" && event.target.value) return;
	event.preventDefault();
	if (showOfficial) {
		showOfficial = false;
	} else if (drawer) {
		document.querySelector<HTMLButtonElement>(drawer === "queue" ? ".fab-music-panel .list-btn" : ".fab-music-panel .lyrics-btn")?.focus();
		drawer = null;
	} else if (state.isExpanded) {
		musicPlayerStore.toggleExpanded();
		document.querySelector<HTMLButtonElement>(".music-fab")?.focus({ preventScroll: true });
	}
}

onMount(() => {
	const unsubscribe = musicPlayerStore.subscribe(next => { state = next; });
	document.addEventListener("keydown", onEscape);
	return () => {
		clearTimeout(announcementTimer);
		unsubscribe();
		document.removeEventListener("keydown", onEscape);
	};
});
</script>

<section class="fab-music-panel card-base" id="music-controls" aria-label="音乐播放器">
	{#if !state.isLoading && !state.playlist.length}
		<div class="missing-queue">
			<strong role="status">{state.errorMessage ? "暂时无法加载歌单" : "暂无可播放的歌曲"}</strong>
			<div class="flex flex-wrap items-center gap-2">
				<button class="btn-regular px-3 h-9 rounded-lg" onclick={() => {
					showOfficial = false;
					void musicPlayerStore.retryPlaylist();
				}}>重新加载</button>
				{#if officialId}
					<button class="btn-regular px-3 h-9 rounded-lg" aria-expanded={showOfficial} onclick={() => showOfficial = !showOfficial}>
						{showOfficial ? "关闭网易云播放器" : "用网易云播放"}
					</button>
					<a class="btn-plain rounded-lg px-2 h-9 inline-flex items-center gap-1" target="_blank" rel="noopener noreferrer" data-no-swup
						href={"https://music.163.com/playlist?id=" + officialId}>原歌单 <Icon icon="material-symbols:open-in-new-rounded" aria-hidden="true" /></a>
				{/if}
			</div>
			{#if showOfficial && officialId}
				<iframe title="网易云音乐歌单" referrerpolicy="no-referrer"
					src={"https://music.163.com/outchain/player?type=0&id=" + officialId + "&auto=0&height=250"}>
				</iframe>
				<small>收起面板会停止网易云播放器。</small>
			{/if}
		</div>
	{:else}
	<div class="fab-music-header">
		<button type="button" class="stage-trigger" aria-label="打开沉浸播放器" title="打开沉浸播放器"
			aria-haspopup="dialog" aria-busy={opening} onclick={openStage} disabled={!state.currentSong.url}>
			<SidebarCover currentSong={state.currentSong} isPlaying={state.isPlaying} isLoading={state.isLoading} />
			<span><Icon icon="material-symbols:open-in-full-rounded" /></span>
		</button>
		<SidebarTrackInfo
			currentSong={state.currentSong} currentTime={state.currentTime} duration={state.duration}
			volume={state.volume} isMuted={state.isMuted} onToggleMute={() => musicPlayerStore.toggleMute()}
			onSetVolume={(amount) => musicPlayerStore.setVolume(amount)}
		/>
	</div>
	<SidebarProgress currentTime={state.currentTime} duration={state.duration} onSeek={(time) => musicPlayerStore.seek(time)} />
	<SidebarControls
		isPlaying={state.isPlaying || state.willAutoPlay}
		isLoading={state.isLoading && !state.currentSong.url}
		isShuffled={state.isShuffled}
		repeatMode={state.isRepeating}
		canSkip={state.playlist.length > 1}
		{mode}
		{drawer}
		onToggleMode={changeMode}
		onPrev={() => musicPlayerStore.prev()}
		onNext={() => musicPlayerStore.next()}
		onTogglePlay={() => musicPlayerStore.toggle()}
		onTogglePlaylist={() => { drawer = drawer === "queue" ? null : "queue"; }}
		onToggleLyrics={() => { drawer = drawer === "lyrics" ? null : "lyrics"; }}
	/>
	<div class="sr-only" aria-live="polite">{state.currentSong.title} {state.currentSong.artist} {mode}</div>
	{#if announcement}
		<span class="mode-note">{announcement}</span>
	{/if}
	{#if state.showError}
		<div class="player-message" role="status">{state.errorMessage}</div>
	{/if}
	{#if drawer === "queue"}
		<SidebarPlaylist
			playlist={state.playlist} currentIndex={state.currentIndex} isPlaying={state.isPlaying}
			show={true} onClose={() => drawer = null} onPlaySong={index => musicPlayerStore.playIndex(index)}
		/>
	{:else if drawer === "lyrics" && !immersive}
		<div class="lyrics-drawer">
			{#await import("./Lyrics.svelte")}
				<p class="text-center text-sm" role="status">正在加载歌词…</p>
			{:then { default: Lyrics }}
				<Lyrics source={state.currentSong.lyrics ?? ""} time={state.currentTime} onSeek={time => musicPlayerStore.seek(time)} />
			{:catch}
				<p class="text-center text-sm" role="status">歌词面板暂时无法打开，请重新打开重试</p>
			{/await}
		</div>
	{/if}
	{/if}
</section>

{#if immersive && Stage}
	<Stage {state} {mode} onClose={() => immersive = false} />
{/if}

<style>
	.fab-music-panel {
		position: relative;
		width: min(22rem, calc(100vw - 2 * var(--fab-group-right, 1.5rem)));
		padding: 1rem 1.1rem;
		border-radius: 1.25rem;
		background: var(--card-bg);
		color: var(--content-main);
		border: 1px solid var(--line-color);
		box-shadow: 0 12px 32px #101e401c;
		max-height: calc(100dvh - var(--music-bottom, 12rem) - 2rem);
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}
	:global(.dark) .fab-music-panel { box-shadow: 0 18px 50px #0006; }
	.fab-music-header { display: flex; align-items: center; gap: .9rem; margin-bottom: .35rem; }
	.stage-trigger { position: relative; flex: none; border-radius: 50%; }
	.stage-trigger span {
		position: absolute;
		bottom: -.12rem;
		right: -.15rem;
		width: 1.45rem;
		height: 1.45rem;
		display: grid;
		place-items: center;
		background: var(--btn-regular-bg);
		color: var(--btn-content);
		border: 2px solid var(--card-bg);
		border-radius: .55rem;
		font-size: .94rem;
	}
	.stage-trigger:is(:hover, :focus-visible) span { background: var(--primary); color: var(--card-bg); }
	.missing-queue { display: grid; gap: .75rem; font-size: .87rem; }
	.missing-queue strong { font-size: 1rem; }
	.missing-queue iframe { width: 100%; border: 0; height: 340px; border-radius: .6rem; }
	.lyrics-drawer { border-top: 1px solid var(--line-divider); padding-top: .6rem; margin-top: .6rem; }
	.mode-note {
		position: absolute;
		top: 1rem;
		right: .9rem;
		background: var(--btn-regular-bg);
		color: var(--btn-content);
		font-size: .82rem;
		border-radius: .6rem;
		padding: .25rem .6rem;
		pointer-events: none;
	}
	.player-message {
		color: var(--btn-content);
		font-size: .86rem;
		padding: .5rem .75rem;
		border-radius: .6rem;
		margin-top: .65rem;
		background: var(--btn-regular-bg);
	}
	@media (width < 640px) {
		.fab-music-panel { padding: .85rem; border-radius: 1rem; }
	}
	@media (max-height: 540px) {
		.fab-music-panel { max-height: calc(100dvh - 2rem); width: min(22rem, calc(100vw - 6rem)); }
	}
</style>
