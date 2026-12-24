<script lang="ts">
import { tick } from "svelte";
import { activeLine, getLyrics, type LyricLine } from "./lyrics";

const { source, time, onSeek, large = false }: {
	source: string;
	time: number;
	onSeek: (time: number) => void;
	large?: boolean;
} = $props();

let status = $state<"loading" | "ready" | "failed">("loading");
let retry = $state(0);
let lines = $state.raw<LyricLine[]>([]);
let current = $derived(activeLine(lines, time));
let panel: HTMLDivElement;
let follow = $state(true);
let lastSource = "";

$effect(() => {
	const address = source;
	void retry;
	const controller = new AbortController();
	let disposed = false;
	lastSource = address;
	follow = true;
	lines = [];
	status = "loading";
	const timeout = setTimeout(() => controller.abort(), 8000);
	getLyrics(address, controller.signal).then((result) => {
		if (disposed) return;
		lines = result;
		status = "ready";
	}).catch(() => {
		if (!disposed) status = "failed";
	}).finally(() => clearTimeout(timeout));
	return () => {
		disposed = true;
		clearTimeout(timeout);
		controller.abort();
	};
});

function centerLine(smooth: boolean) {
	if (!panel?.isConnected || !follow) return;
	const line = panel.querySelector<HTMLElement>('[aria-current="true"]') ?? panel.firstElementChild;
	if (!(line instanceof HTMLElement)) return;
	panel.scrollTo({
		top: line.offsetTop - (panel.clientHeight - line.offsetHeight) / 2,
		behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
	});
}

$effect(() => {
	const index = current;
	const address = source;
	if (!follow || !lines.length) return;
	tick().then(() => {
		if (address === lastSource && current === index) centerLine(large && index > 0);
	});
});

function keepCentered(node: HTMLElement) {
	if (!large) return;
	const observer = new ResizeObserver(() => centerLine(false));
	observer.observe(node);
	return { destroy: () => observer.disconnect() };
}
</script>

{#if status === "loading"}
	<p class="lyrics-status" role="status">正在加载歌词…</p>
{:else if status === "failed"}
	<div class="lyrics-status" role="status">歌词暂时无法加载 <button class="btn-regular rounded-lg px-2 py-1" onclick={() => retry++}>重试</button></div>
{:else if !lines.length}
	<p class="lyrics-status" role="status">这首歌暂无同步歌词</p>
{:else}
	<div class="lyric-lines" class:large bind:this={panel} use:keepCentered onwheel={() => follow = false} ontouchmove={() => follow = false}>
		{#each lines as line, i}
			<button type="button" aria-current={current === i ? "true" : undefined}
				onclick={() => { onSeek(line.time); follow = true; }}>{line.text}</button>
		{/each}
	</div>
	{#if !follow}
		<button type="button" class="btn-plain w-full h-8 text-sm" class:resume-line={large} onclick={() => follow = true}>回到当前歌词</button>
	{/if}
{/if}

<style>
	.lyric-lines {
		position: relative;
		max-height: min(14rem, 26dvh);
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}
	.lyric-lines button {
		display: block;
		width: 100%;
		border-radius: .65rem;
		padding: .5rem;
		font-size: .92rem;
		color: var(--content-meta);
		white-space: pre-line;
		overflow-wrap: anywhere;
		line-height: 1.55;
	}
	.lyric-lines button[aria-current=true] {
		color: var(--btn-content);
		background: var(--btn-regular-bg);
		font-weight: 600;
	}
	.lyric-lines button:hover { color: var(--primary); }
	.lyric-lines.large {
		height: 100%;
		max-height: none;
		scrollbar-width: none;
		mask-image: linear-gradient(transparent, black 15%, black 85%, transparent);
		padding-block: 44cqh;
	}
	.large button {
		font-size: clamp(1.08rem, min(2.15vw, 4.4dvh), 1.85rem);
		padding: clamp(.45rem, 1.6dvh, 1.25rem) .6rem;
		font-weight: 600;
		color: #ffffff97;
		text-align: center;
		text-wrap: balance;
	}
	.large button[aria-current=true], .large button:is(:hover, :focus-visible) {
		color: white;
		background: none;
	}
	.resume-line {
		position: absolute;
		bottom: 0;
		left: 50%;
		translate: -50% 0;
		width: max-content;
		padding: 0 1rem;
		border-radius: 2rem;
		background: #101622ea;
		color: white;
	}
	@media (prefers-reduced-motion: no-preference) {
		.large button { transition: color .2s; }
	}
	.lyrics-status { text-align: center; font-size: .88rem; padding: 1.25rem 0; color: var(--content-meta); }
</style>
