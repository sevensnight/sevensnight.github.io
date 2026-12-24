<script lang="ts">
import Icon from "@iconify/svelte";
import { formatDateToYYYYMMDD } from "@utils/date-utils";
import { halfYear } from "./calendar";
import type { Group, Post } from "./types";

const { groups }: { groups: Group[] } = $props();
const years = $derived(groups.map(({ year, posts }) => ({
	year, posts: posts.filter(post => post.canResume && post.url),
})).filter(group => group.posts.length));
let chosen = $state<number>();
let selected = $state("");
const group = $derived(years.find(item => item.year === chosen) ?? years[0]);
const days = $derived.by(() => {
	const map = new Map<string, Post[]>();
	for (const post of group?.posts ?? []) {
		const date = formatDateToYYYYMMDD(post.data.published, post.data._publishedDateOnly);
		const entries = map.get(date) ?? [];
		entries.push(post);
		map.set(date, entries);
	}
	return map;
});
const halves = $derived(group ? [halfYear(group.year, 0, days), halfYear(group.year, 6, days)] : []);
const entries = $derived(days.get(selected));
</script>

{#if group}
	<section class="writing" aria-label="写作热力图" data-pagefind-ignore>
		<header>
			<h2><Icon icon="material-symbols:calendar-month-rounded" />写作足迹</h2>
			<span class="stats">{group.posts.length} 篇公开文章 · {days.size} 天</span>
			{#if years.length > 1}
				<select aria-label="写作年份" value={group.year} onchange={e => { chosen = Number(e.currentTarget.value); selected = ""; }}>
					{#each years as { year }}<option value={year}>{year}</option>{/each}
				</select>
			{:else}
				<span class="year">{group.year}</span>
			{/if}
		</header>
		<div class="calendar">
			{#each halves as { columns, firstMonth, months, cells, offset, tail } (firstMonth)}
				<div class="half" style:--weeks={columns}>
					<div class="months" aria-hidden="true">
						{#each months as { column, month }}
							<span style:grid-column={column + 1}>{month}月</span>
						{/each}
					</div>
					<div class="cells">
						<!-- One paint pattern for all blank dates. Only dates with posts have DOM controls. -->
						<svg viewBox={"0 0 " + columns * 12 + " 84"} preserveAspectRatio="none" aria-hidden="true">
							<defs>
								<pattern id={"weeks-" + firstMonth} width="12" height="12" patternUnits="userSpaceOnUse">
									<rect x="1" y="1" width="10" height="10" rx="2.5" fill="var(--empty)" />
								</pattern>
							</defs>
							<rect width="100%" height="100%" fill={`url(#weeks-${firstMonth})`} />
							<rect width="12" height={offset * 12} fill="var(--card-bg)" />
							<rect x={(columns - 1) * 12} y={84 - tail * 12} width="12" height={tail * 12} fill="var(--card-bg)" />
						</svg>
						{#each cells as cell (cell.date)}
							{@const many = cell.entries.length > 1}
							{@const label = cell.date + " · " + cell.entries.map(post => post.data.title).join("、")}
							<div class="day" class:right={cell.column > columns / 2} style:grid-column={cell.column + 1}
								style:grid-row={cell.row + 1} style:--level={Math.min(100, 34 + cell.entries.length * 24) + "%"}>
								{#if many}
									<button type="button" aria-label={label} aria-expanded={selected === cell.date}
										onclick={() => selected = selected === cell.date ? "" : cell.date}></button>
								{:else}
									<a href={cell.entries[0].url} aria-label={label}></a>
								{/if}
								<span class="tip" aria-hidden="true">{label}</span>
							</div>
						{/each}
					</div>
				</div>
			{/each}
		</div>
		<footer>
			<span>点击色块查看文章</span>
			<span class="key">少<i></i><i></i><i></i><i></i>多</span>
		</footer>
		{#if entries && entries.length > 1}
			<div class="day-posts">
				<strong>{selected} · {entries.length} 篇</strong>
				{#each entries as post (post.id)}
					<a href={post.url}>{post.data.title}<Icon icon="material-symbols:arrow-forward-rounded" /></a>
				{/each}
			</div>
		{/if}
	</section>
{/if}

<style>
	.writing {
		--empty: color-mix(in srgb, var(--primary) 12%, var(--card-bg));
		container-type: inline-size;
		margin-bottom: 1rem;
	}
	header, h2, footer, .key, .day-posts a { display: flex; align-items: center; }
	header { flex-wrap: wrap; gap: .55rem .9rem; margin-bottom: 1rem; }
	h2 { gap: .45rem; color: var(--content-main); font-size: 1.17rem; font-weight: 600; }
	h2 :global(svg) { color: var(--primary); font-size: 1.42rem; }
	.stats, footer, .months { color: var(--content-meta); font-size: .82rem; }
	.year, select { margin-left: auto; background: var(--btn-regular-bg); color: var(--btn-content); padding: .2rem .6rem; border-radius: .55rem; font-size: .9rem; }
	select { cursor: pointer; font-family: inherit; }
	.calendar { display: grid; grid-template-columns: 1fr 1fr; gap: .55rem; }
	.months, .cells { display: grid; grid-template-columns: repeat(var(--weeks), minmax(0, 1fr)); }
	.months { margin-bottom: .28rem; white-space: nowrap; }
	.cells {
		position: relative;
		aspect-ratio: var(--weeks) / 7;
		grid-template-rows: repeat(7, 1fr);
	}
	.cells svg { position: absolute; width: 100%; height: 100%; pointer-events: none; }
	.day { position: relative; }
	.day a, .day button { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
	.day a::before, .day button::before, .key i {
		display: block;
		border-radius: 23%;
		background: color-mix(in srgb, var(--primary) var(--level), var(--card-bg));
	}
	.day a::before, .day button::before { content: ""; position: absolute; inset: 7%; }
	.day:focus-within, .day:hover, .day:has([aria-expanded=true]) { outline: 2px solid var(--btn-content); border-radius: 28%; }
	.tip {
		display: none;
		position: absolute;
		inset: auto auto calc(100% + .55rem) 0;
		background: var(--content-main);
		color: var(--card-bg);
		width: max-content;
		max-width: min(20rem, 46cqw);
		line-height: 1.4;
		font-size: .8rem;
		z-index: 3;
		padding: .5rem .7rem;
		border-radius: .65rem;
		overflow-wrap: anywhere;
		pointer-events: none;
	}
	.right .tip { left: auto; right: 0; }
	@container (width > 640px) {
		.half:first-child .day .tip { left: 0; right: auto; }
		.half:last-child .day .tip { left: auto; right: 0; }
	}
	.day:has(:focus-visible) .tip { display: block; }
	@media (hover: hover) { .day:hover .tip { display: block; } }
	footer { justify-content: space-between; margin-top: .7rem; font-size: .77rem; }
	.key { gap: .2rem; }
	.key i { width: .7rem; height: .7rem; background: var(--empty); }
	.key i:nth-child(2) { --level: 58%; }
	.key i:nth-child(3) { --level: 82%; }
	.key i:nth-child(4) { --level: 100%; }
	.key i:not(:first-child) { background: color-mix(in srgb, var(--primary) var(--level), var(--card-bg)); }
	.day-posts { display: grid; gap: .25rem; margin-top: .75rem; font-size: .91rem; color: var(--content-main); }
	.day-posts a { justify-content: space-between; color: var(--btn-content); padding: .3rem .6rem; background: var(--btn-plain-bg-hover); border-radius: .5rem; }
	.day-posts a :global(svg) { flex: none; }
	@container (max-width: 640px) {
		.calendar { grid-template-columns: 1fr; }
		.months { font-size: .72rem; }
	}
	@container (max-width: 340px) {
		.stats { order: 3; width: 100%; }
	}
</style>
