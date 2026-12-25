<script lang="ts">
import Icon from "@iconify/svelte";
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import { requestResume, unfinishedPosts } from "@/scripts/reading-position";
import { formatDateToYYYYMMDD, getPostDateParts } from "@utils/date-utils";
import { comparePublishedDatesDescending } from "@utils/post-date-utils";
import { onMount, type Snippet } from "svelte";
import WritingHeatmap from "./WritingHeatmap.svelte";
import type { ArchivePanelProps, Group, Post } from "./types";

const { sortedPosts, children }: ArchivePanelProps & { children?: Snippet } = $props();
let search = $state("");
let showReading = $state(false);
let recent = $state.raw<ReturnType<typeof unfinishedPosts<Post>>>([]);

// 静态 HTML 输出完整归档，挂载后再应用当前 URL 的筛选条件。
onMount(() => {
	const sync = () => {
		search = window.location.search;
		recent = unfinishedPosts(groups.flatMap((group) => group.posts), location.origin);
		if (!recent.length) showReading = false;
	};
	const onStorage = (event: StorageEvent) => {
		if (!event.key || event.key.startsWith("reading:")) sync();
	};
	sync();
	document.addEventListener("swup:page:view", sync);
	document.addEventListener("study:progress-change", sync);
	window.addEventListener("popstate", sync);
	window.addEventListener("pageshow", sync);
	window.addEventListener("storage", onStorage);
	return () => {
		document.removeEventListener("swup:page:view", sync);
		document.removeEventListener("study:progress-change", sync);
		window.removeEventListener("popstate", sync);
		window.removeEventListener("pageshow", sync);
		window.removeEventListener("storage", onStorage);
	};
});

function formatDate(date: Date, dateOnly: boolean) {
	return formatDateToYYYYMMDD(date, dateOnly).slice(5);
}

function formatTag(tagList: string[]) {
	return tagList.map((t) => `#${t}`).join(" ");
}

const groups: Group[] = $derived.by(() => {
	const params = new URLSearchParams(search);
	const tags = params.getAll("tag");
	const categories = params.getAll("category");
	const uncategorized = params.get("uncategorized");
	let filteredPosts: Post[] = sortedPosts;

	if (tags.length > 0) {
		filteredPosts = filteredPosts.filter(
			(post) =>
				Array.isArray(post.data.tags) &&
				post.data.tags.some((tag) => tags.includes(tag)),
		);
	}

	if (categories.length > 0) {
		filteredPosts = filteredPosts.filter(
			(post) => post.data.category && categories.includes(post.data.category),
		);
	}

	if (uncategorized) {
		filteredPosts = filteredPosts.filter((post) => !post.data.category);
	}

	// 按发布时间倒序排序，确保不受置顶影响
	filteredPosts = filteredPosts
		.slice()
		.sort((a, b) =>
			comparePublishedDatesDescending(
				a.data.published,
				b.data.published,
				a.id,
				b.id,
			),
		);

	const grouped = filteredPosts.reduce(
		(acc, post) => {
			const year = getPostDateParts(
				post.data.published,
				post.data._publishedDateOnly,
			).year;
			if (!acc[year]) {
				acc[year] = [];
			}
			acc[year].push(post);
			return acc;
		},
		{} as Record<number, Post[]>,
	);

	const groupedPostsArray = Object.keys(grouped).map((yearStr) => ({
		year: Number.parseInt(yearStr, 10),
		posts: grouped[Number.parseInt(yearStr, 10)],
	}));

	groupedPostsArray.sort((a, b) => b.year - a.year);

	return groupedPostsArray;
});
</script>

<div class="card-base px-4 sm:px-8 py-6">
	<WritingHeatmap {groups} />
	{#if groups.reduce((total, group) => total + group.posts.length, 0) === sortedPosts.length}
		{@render children?.()}
	{/if}
	{#if !groups.length}<p class="text-60 py-3 text-center">这个筛选条件下还没有文章</p>{/if}
	{#each groups as group, index (group.year)}
		<div>
			<div class="flex flex-row w-full items-center h-15">
				<div
					class="w-[15%] md:w-[10%] transition text-2xl font-bold text-right text-75"
				>
					{group.year}
				</div>
				<div class="w-[15%] md:w-[10%]">
					<div
						class="h-3 w-3 bg-none rounded-full outline outline-(--primary) mx-auto
                  -outline-offset-2 z-50"
					></div>
				</div>
				<div class="flex-1 transition text-left text-50">
					{group.posts.length}
					{i18n(
						group.posts.length === 1
							? I18nKey.postCount
							: I18nKey.postsCount,
					)}
				</div>
				{#if index === 0 && recent.length}
					<button class="btn-regular resume-toggle" type="button"
						aria-expanded={showReading} aria-controls="archive-reading"
						onclick={() => showReading = !showReading}>
						<Icon icon="material-symbols:history-rounded" />
						继续阅读
						<span>{recent.length}</span>
						<Icon icon="material-symbols:expand-more-rounded" />
					</button>
				{/if}
				{#if index === 0}
					<button type="button" class="btn-regular shelf-toggle ml-2" aria-label="阅读中心" title="阅读中心" aria-haspopup="dialog"
						onclick={async () => (await import("@/scripts/study/panel")).showStudy("library")}>
						<Icon icon="material-symbols:bookmarks-outline-rounded" />
						<span class="hidden sm:inline">阅读中心</span>
					</button>
				{/if}
			</div>

			{#if index === 0 && recent.length}
				<nav id="archive-reading" aria-label="未读完的文章" hidden={!showReading} data-pagefind-ignore>
					{#each recent as { post, path, percent } (path)}
						<a href={post.url} title={post.data.title}
							onclick={(event) => {
								if (event.button === 0 && !event.defaultPrevented && !event.metaKey &&
									!event.ctrlKey && !event.altKey && !event.shiftKey) requestResume(path);
							}}>
							<span>{post.data.title}</span>
							<progress max="100" value={percent} aria-label="阅读进度"></progress>
							<small>{percent}%</small>
							<Icon icon="material-symbols:arrow-forward-rounded" />
						</a>
					{/each}
				</nav>
			{/if}

			{#each group.posts as post (post.id)}
				<a
					href={post.url || `/posts/${post.id}/`}
					aria-label={post.data.title}
					data-preview-post={post.canResume ? "" : undefined}
					class="group btn-plain block! h-10 w-full rounded-lg hover:text-[initial]"
				>
					<div
						class="flex flex-row justify-start items-center h-full"
					>
						<!-- date -->
						<div
							class="w-[15%] md:w-[10%] transition text-sm text-right text-50"
						>
							{formatDate(post.data.published, post.data._publishedDateOnly)}
						</div>

						<!-- dot and line -->
						<div
							class="w-[15%] md:w-[10%] relative dash-line h-full flex items-center"
						>
							<div
								class="transition-all mx-auto w-1 h-1 rounded group-hover:h-5
                       bg-[oklch(0.5_0.05_var(--hue))] group-hover:bg-(--primary) outline-4 z-50
                       outline-(--card-bg)
                       group-hover:outline-(--btn-plain-bg-hover)
                       group-active:outline-(--btn-plain-bg-active)"
							></div>
						</div>

						<!-- post title -->
						<div
							class="w-[70%] md:max-w-[65%] md:w-[65%] text-left font-bold
                     group-hover:translate-x-1 transition-all group-hover:text-(--primary)
                     text-75 pr-8 whitespace-nowrap text-ellipsis overflow-hidden"
						>
							{post.data.title}
						</div>

						<!-- tag list -->
						<div
							class="hidden md:block md:w-[15%] text-left text-sm transition
                     whitespace-nowrap text-ellipsis overflow-hidden text-30"
						>
							{formatTag(post.data.tags)}
						</div>
					</div>
				</a>
			{/each}
		</div>
	{/each}
</div>

<style>
	.resume-toggle, .shelf-toggle {
		display: inline-flex;
		gap: .35rem;
		align-items: center;
		padding: .48rem .65rem;
		border-radius: .8rem;
		font-size: .9rem;
		font-family: inherit;
		white-space: nowrap;
	}
	.resume-toggle :global(svg), .shelf-toggle :global(svg) { font-size: 1.1rem; }
	.resume-toggle[aria-expanded="true"] :global(svg:last-child) { transform: rotate(180deg); }
	#archive-reading {
		/* Leave room for the half-height timeline connector on the first post. */
		margin: .3rem 0 1.25rem;
		padding: .4rem;
		border-radius: .9rem;
		background: var(--btn-plain-bg-hover);
	}
	#archive-reading a {
		display: grid;
		align-items: center;
		grid-template-columns: minmax(0, 1fr) min(22%, 8rem) 3rem auto;
		gap: .65rem;
		padding: .75rem;
		font-size: .95rem;
		border-radius: .65rem;
		color: var(--btn-content);
	}
	#archive-reading a:hover, #archive-reading a:focus-visible { background: var(--card-bg); }
	#archive-reading a span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	#archive-reading small { font-size: .85rem; text-align: right; }
	#archive-reading progress {
		appearance: none;
		width: 100%;
		height: .32rem;
		overflow: hidden;
		background: var(--card-bg);
		border: 0;
		border-radius: .5rem;
	}
	progress::-webkit-progress-bar { background: var(--card-bg); }
	progress::-webkit-progress-value { background: var(--primary); }
	progress::-moz-progress-bar { background: var(--primary); }
	@media (width < 540px) {
		#archive-reading a { grid-template-columns: minmax(0, 1fr) 2.5rem auto; gap: .4rem; }
		#archive-reading progress { grid-column: 1 / -1; grid-row: 2; }
		#archive-reading a span { white-space: normal; overflow-wrap: anywhere; }
		.resume-toggle, .shelf-toggle { padding: .45rem; gap: .25rem; }
	}
</style>
