<script lang="ts">
interface Props {
	currentTime: number;
	duration: number;
	onSeek: (time: number) => void;
}

const { currentTime, duration, onSeek }: Props = $props();
const progress = $derived(duration > 0 ? Math.max(0, Math.min(100, currentTime / duration * 100)) : 0);

function format(seconds: number) {
	return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

function handleKeyDown(event: KeyboardEvent) {
	if (!duration || event.altKey || event.metaKey || event.ctrlKey) return;
	const positions: Record<string, number> = {
		ArrowLeft: currentTime - 5, ArrowDown: currentTime - 5,
		ArrowRight: currentTime + 5, ArrowUp: currentTime + 5,
		Home: 0, End: duration,
	};
	if (!Object.hasOwn(positions, event.key)) return;
	event.preventDefault();
	onSeek(Math.max(0, Math.min(duration, positions[event.key])));
}
</script>

<div class="sidebar-progress-wrapper">
	<input type="range" class="sidebar-progress-bar" aria-label="播放进度" aria-valuetext={format(currentTime) + " / " + format(duration)}
		min="0" max={duration || 1} step="0.1" value={currentTime} disabled={!duration}
		style:--progress={progress + "%"} oninput={(event) => onSeek(event.currentTarget.valueAsNumber)}
		onkeydown={handleKeyDown} />
</div>

<style>
	.sidebar-progress-wrapper { display: flex; align-items: center; }
	.sidebar-progress-bar {
		appearance: none;
		margin: 0;
		height: 1.65rem;
		width: 100%;
		cursor: pointer;
		background: linear-gradient(to right, var(--primary) var(--progress), var(--btn-regular-bg) var(--progress)) center / 100% .36rem no-repeat;
		border-radius: .65rem;
		accent-color: var(--primary);
		touch-action: pan-y;
	}
	.sidebar-progress-bar::-webkit-slider-thumb {
		appearance: none;
		width: .85rem;
		height: .85rem;
		border-radius: 50%;
		background: var(--primary);
		border: 2px solid var(--card-bg);
		box-shadow: 0 0 0 1px var(--primary);
	}
	.sidebar-progress-bar::-moz-range-thumb {
		width: .74rem;
		height: .74rem;
		border-radius: 50%;
		background: var(--primary);
		border: 2px solid var(--card-bg);
	}
	.sidebar-progress-bar:disabled { opacity: .55; cursor: default; }
	.sidebar-progress-bar:focus-visible { outline: 2px solid var(--primary); }
</style>
