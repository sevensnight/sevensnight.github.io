<script lang="ts">
import Icon from "@iconify/svelte";
import { onMount, tick, untrack } from "svelte";
import { catalog, loadArticle, referenceLabel, referenceLocation, type ReadingEntry, type Reference, sectionTitle, showSection } from "@/scripts/reference-panel";

const { initial, anchor, startPinned, dismiss }: {
	initial: Reference;
	anchor: HTMLElement;
	startPinned: boolean;
	dismiss: () => void;
} = $props();

let pane: HTMLElement;
let content: HTMLDivElement;
let pinButton: HTMLButtonElement;
let pinned = $state(false);
let tall = $state(false);
let source = $state.raw(untrack(() => initial));
let articles = $state.raw<ReadingEntry[]>([]);
let loading = $state(false);
let failed = $state(false);
let request: AbortController | undefined;
let timer = 0;
let drag: { x: number; y: number; width: number; height: number } | undefined;
const sections = $derived(pinned && source.body ? [...source.body.querySelectorAll<HTMLElement>("h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]")] : []);
const local = $derived(!source.entry);
const exact = $derived(source.heading && !source.heading.matches("h1,h2,h3,h4,h5,h6"));
const target = $derived.by(() => {
	if (!source.body) return source.href;
	const id = source.lineAnchor || source.heading?.id;
	return source.href.split("#")[0] + (id ? "#" + encodeURIComponent(id) : "");
});

export function isPinned() { return pinned; }

$effect(() => {
	if (source.body && content) showSection(content, source.body, source.heading, source.lineAnchor);
});

function position(x: number, y: number, width: number, height: number) {
	pane.style.setProperty("--left", Math.max(12, Math.min(x, innerWidth - width - 12)) + "px");
	pane.style.setProperty("--top", Math.max(12, Math.min(y, innerHeight - height - 12)) + "px");
}

function place() {
	const box = pane.getBoundingClientRect();
	const from = anchor.getBoundingClientRect();
	const right = from.right + 12;
	const left = from.left - 12 - box.width;
	const x = right + box.width <= innerWidth - 12 ? right : left >= 12 ? left : from.left;
	const y = x === from.left ? (from.bottom + box.height < innerHeight ? from.bottom + 10 : from.top - box.height - 10) : from.top - 18;
	position(startPinned ? innerWidth - box.width - 88 : x, startPinned ? 94 : y, box.width, box.height);
}

function beginDrag(e: PointerEvent & { currentTarget: HTMLButtonElement }) {
	if (!pinned || e.button !== 0 || matchMedia("(max-width: 680px)").matches) return;
	const rect = pane.getBoundingClientRect();
	drag = { x: e.clientX - rect.left, y: e.clientY - rect.top, width: rect.width, height: rect.height };
	e.currentTarget.setPointerCapture(e.pointerId);
}

function move(e: PointerEvent) {
	if (drag) position(e.clientX - drag.x, e.clientY - drag.y, drag.width, drag.height);
}

function close() {
	if (pane.contains(document.activeElement)) anchor.focus({ preventScroll: true });
	if (pinned) document.dispatchEvent(new Event("reference:close"));
	dismiss();
}

function scheduleClose() {
	clearTimeout(timer);
	if (!pinned) timer = window.setTimeout(() => {
		if (!pinned && !pane.matches(":hover,:focus-within") && !anchor.matches(":hover")) dismiss();
	}, 220);
}

async function choose(entry?: ReadingEntry, hash = "") {
	request?.abort();
	const controller = new AbortController();
	request = controller;
	failed = false;
	loading = false;
	if (!entry) {
		source = initial;
		if (initial.entry) return choose(initial.entry, new URL(initial.href, location.href).hash);
		return;
	}
	source = { entry, href: entry.paths[0] + hash };
	loading = true;
	try {
		const body = await loadArticle(entry, controller.signal);
		if (controller.signal.aborted) return;
		source = { entry, body, href: entry.paths[0], ...referenceLocation(body,hash) };
	} catch {
		if (!controller.signal.aborted) failed = true;
	} finally {
		if (!controller.signal.aborted) loading = false;
	}
}

function togglePin() {
	if (pinned) return close();
	pinned = true;
	document.dispatchEvent(new Event("reference:pin"));
	clearTimeout(timer);
	document.querySelector("[data-compare]")?.setAttribute("aria-expanded", "true");
	void tick().then(() => {
		if (!pane?.isConnected) return;
		const box = pane.getBoundingClientRect();
		position(box.x, box.y, box.width, box.height);
	});
	if (source.entry) void choose(source.entry, new URL(source.href, location.href).hash);
}

onMount(() => {
	const scope = new AbortController();
	const { signal } = scope;
	if (startPinned) togglePin();
	void tick().then(() => {
		if (signal.aborted) return;
		place();
		if (startPinned) pinButton?.focus({ preventScroll: true });
	});
	anchor.addEventListener("pointerleave", scheduleClose, { signal });
	window.addEventListener("resize", () => {
		const rect = pane.getBoundingClientRect();
		position(rect.x, rect.y, rect.width, rect.height);
	}, { signal });
	window.addEventListener("keydown", event => {
		if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector(
			"dialog[open], .fancybox__container, .floating-toc-panel.show, #search-panel:not([inert]), #mobile-toc-panel:not([inert]), #display-setting:not([inert])"
		)) {
			event.preventDefault();
			close();
		}
	}, { signal, capture: true });
	document.addEventListener("pointerdown", event => {
		if (!pinned && event.target instanceof Node && !pane.contains(event.target)) dismiss();
	}, { signal });
	document.addEventListener("click", event => {
		if (!(event.target instanceof Element)) return;
		const link = event.target.closest("a[href]");
		// In-page navigation (particularly the TOC) must keep the pinned
		// section in place. Swup or pagehide handles actual page changes.
		if (link && pane.contains(link) && !event.ctrlKey && !event.metaKey && link.getAttribute("target") !== "_blank") dismiss();
	}, { signal });
	// The local section is usable even with the network disabled.
	const load = () => {
		void catalog(signal).then(list => {
			if (!signal.aborted) articles = list;
		}).catch(() => {});
	};
	if (startPinned) load();
	else pinButton.addEventListener("click", load, { signal, once: true });
	return () => {
		scope.abort();
		request?.abort();
		clearTimeout(timer);
		document.querySelector("[data-compare]")?.setAttribute("aria-expanded", "false");
	};
});
</script>

<aside class="reference-pane" class:pinned class:tall bind:this={pane} aria-label="对照阅读" data-pagefind-ignore
	onpointerenter={() => clearTimeout(timer)} onpointerleave={scheduleClose} onfocusout={scheduleClose}>
	<header>
		<button type="button" class="grip" disabled={!pinned} aria-label="移动对照窗口" title="拖动窗口"
			onpointerdown={beginDrag} onpointermove={move} onlostpointercapture={() => drag = undefined}>
			<Icon icon="material-symbols:drag-indicator" />
		</button>
		<strong>{pinned ? "对照阅读" : local ? "章节预览" : "文章预览"}</strong>
		<button type="button" class="height" aria-label={tall ? "缩小窗口" : "放大窗口"} onclick={() => tall = !tall}>
			<Icon icon={tall ? "material-symbols:close-fullscreen-rounded" : "material-symbols:open-in-full-rounded"} />
		</button>
		<button type="button" class="pin" aria-label={pinned ? "取消固定并关闭" : "固定对照"} title={pinned ? "取消固定并关闭" : "固定对照"}
			aria-pressed={pinned} bind:this={pinButton} onclick={togglePin}>
			<Icon icon={pinned ? "material-symbols:keep-rounded" : "material-symbols:keep-outline-rounded"} />
			{pinned ? "已固定" : "固定"}
		</button>
		<button type="button" aria-label="关闭对照阅读" onclick={close}>
			<Icon icon="material-symbols:close-rounded" />
		</button>
	</header>
	{#if pinned}
		<div class="choices">
			{#if articles.length}
				<select aria-label="对照文章" value={source.entry?.paths[0] ?? ""} onchange={e => {
					const item = articles.find(entry => entry.paths[0] === e.currentTarget.value);
					void choose(item);
				}}>
					{#if !initial.entry}<option value="">本文</option>{/if}
					{#each articles as entry (entry.paths[0])}
						<option value={entry.paths[0]}>{entry.title}</option>
					{/each}
				</select>
			{/if}
			{#if sections.length}
				<select aria-label="对照章节" value={source.lineAnchor || source.heading?.id || ""}
					onchange={e => source = { ...source, lineAnchor: undefined, heading: sections.find(item => item.id === e.currentTarget.value) }}>
					{#if exact}<option value={source.lineAnchor || source.heading?.id}>{referenceLabel(source)}</option>{/if}
					<option value="">开篇</option>
					{#each sections as heading}
						<option value={heading.id}>{sectionTitle(heading)}</option>
					{/each}
				</select>
			{/if}
		</div>
	{/if}
	<div class="reference-scroll" class:reading={!!source.body}>
		{#if !pinned || !sections.length}
			<h3>{source.entry?.title ?? (exact ? referenceLabel(source) : sectionTitle(source.heading))}</h3>
		{/if}
		{#if source.body}
			<div class="excerpt" bind:this={content}></div>
		{:else if source.entry}
			<small>{source.entry.date} {source.entry.category ?? ""}</small>
			<p>{source.entry.description || "固定后可以选择章节对照阅读。"}</p>
			{#if loading}<p role="status">正在加载正文…</p>{/if}
			{#if failed}<p role="status">暂时无法加载正文，请打开原文查看。</p>{/if}
		{/if}
	</div>
	<footer>
		{#if pinned && sections.length}
			{@const index = sections.indexOf(source.heading!)}
			<button type="button" aria-label="上一节" disabled={index < 0} onclick={() => source = { ...source, lineAnchor: undefined, heading: sections[index - 1] }}>
				<Icon icon="material-symbols:chevron-left-rounded" />
			</button>
			<span>{index < 0 ? (exact ? referenceLabel(source) : "开篇") : (index + 1) + " / " + sections.length}</span>
			<button type="button" aria-label="下一节" disabled={index + 1 >= sections.length} onclick={() => source = { ...source, lineAnchor: undefined, heading: sections[index + 1] }}>
				<Icon icon="material-symbols:chevron-right-rounded" />
			</button>
		{/if}
		<a href={target} data-no-swup={local && exact ? "" : undefined} target={local ? undefined : "_blank"} rel="noopener noreferrer"
			onclick={event => {
				if (!local || !exact || !source.body || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
				event.preventDefault();
				event.stopPropagation();
				source.body.dispatchEvent(new CustomEvent("study:jump", { bubbles: true, detail: source.lineAnchor || source.heading?.id }));
				dismiss();
			}}>
			{local ? "跳到原文" : "打开原文"}
			<Icon icon={local ? "material-symbols:arrow-forward-rounded" : "material-symbols:open-in-new-rounded"} />
		</a>
	</footer>
</aside>

<style>
	.reference-pane :global(pre mark) {
		background: var(--btn-regular-bg);
		color: var(--btn-content);
		border-radius: .25rem;
	}
	.reference-pane {
		position: fixed;
		z-index: 76;
		left: var(--left, 1rem);
		top: var(--top, 5rem);
		width: min(24rem, calc(100vw - 24px));
		max-height: min(26rem, calc(100dvh - 24px));
		display: flex;
		flex-direction: column;
		overflow: hidden;
		background: var(--card-bg);
		color: var(--content-main);
		border: 1px solid var(--line-color);
		border-radius: 1.25rem;
		box-shadow: 0 1rem 3.6rem #0a183030, 0 2px 8px #0a183010;
		font-size: .93rem;
		line-height: 1.65;
	}
	:global(.dark) .reference-pane { box-shadow: 0 1rem 3rem #0007; }
	.pinned {
		/* Keep existing floating controls, the TOC and player accessible. */
		z-index: 49;
		resize: both;
		min-width: min(19rem, calc(100vw - 24px));
		min-height: min(15rem, calc(100dvh - 24px));
		height: min(32rem, 64dvh);
		max-width: calc(100vw - var(--left, 0px) - 12px);
		max-height: calc(100dvh - var(--top, 0px) - 12px);
	}
	header, footer, button, footer a, .choices {
		display: flex;
		align-items: center;
		gap: .35rem;
	}
	header, footer { flex: none; padding: .45rem .7rem; }
	header { border-bottom: 1px solid var(--line-divider); }
	strong { flex: 1; }
	button, footer a {
		justify-content: center;
		color: var(--btn-content);
		min-height: 2.1rem;
		min-width: 2.1rem;
		border-radius: .7rem;
		font-size: .87rem;
	}
	button:disabled { opacity: .42; }
	button:enabled:hover, footer a:hover, button[aria-pressed=true] { background: var(--btn-regular-bg); }
	.pin, footer a { padding-inline: .5rem; }
	.reference-pane :global(svg) { font-size: 1.16rem; }
	.grip { cursor: move; touch-action: none; }
	.grip:disabled, .height { display: none; }
	.choices { flex-wrap: wrap; padding: .6rem .9rem .1rem; }
	select {
		flex: 1 1 10rem;
		min-width: 0;
		text-overflow: ellipsis;
		padding: .35rem .55rem;
		border-radius: .55rem;
		color: var(--btn-content);
		background: var(--btn-regular-bg);
		font: inherit;
		font-size: .86rem;
	}
	.reference-scroll {
		min-height: 0;
		flex: 1 1 auto;
		padding: .85rem 1.1rem;
		overflow-y: auto;
		overflow-wrap: anywhere;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}
	h3 { font-size: 1.06rem; font-weight: 600; margin-bottom: .45rem; }
	small, footer span { color: var(--content-meta); font-size: .82rem; }
	p { white-space: pre-line; margin-top: .45rem; }
	.excerpt :global(:is(p,pre,h4,ul,ol,table,blockquote,math[display="block"])) { margin-block: .6rem; }
	.excerpt :global(:is(ul,ol)) { padding-left: 1.25rem; list-style: revert; }
	.excerpt :global(:is(pre,table,math[display="block"])) { display: block; overflow: auto; max-width: 100%; }
	.excerpt :global(pre) { padding: .8rem; background: var(--btn-plain-bg-hover); border-radius: .6rem; font-size: .83rem; }
	.excerpt :global(:is(th,td)) { border: 1px solid var(--line-color); padding: .25rem .45rem; }
	.excerpt :global(h4) { color: var(--btn-content); font-weight: 600; }
	footer { border-top: 1px solid var(--line-divider); }
	footer a { margin-left: auto; }
	@media (width <= 680px) {
		.reference-pane {
			left: .5rem;
			right: calc(var(--fab-group-right, .5rem) + var(--fab-button-size, 2.5rem) + .55rem);
			bottom: .5rem;
			top: auto;
			resize: none;
			width: auto !important;
			min-width: 0;
			max-width: none;
			height: min(50dvh, 26rem) !important;
			max-height: calc(100dvh - 2rem);
			padding-bottom: env(safe-area-inset-bottom);
		}
		.tall { height: 78dvh !important; }
		.grip { display: none; }
		.height { display: flex; }
	}
	@media (prefers-reduced-motion: no-preference) {
		.reference-pane { animation: pane-in .14s ease-out; }
		@keyframes pane-in { from { opacity: .3; transform: translateY(5px); } }
	}
	@media print { .reference-pane { display: none; } }
</style>
