import { readFavorites, hasTemporaryFavorites, saveFavorites } from "../../components/widgets/music-player/favorites";
import { favoritesKey } from "../../components/widgets/music-player/queue-key";
import {
	applyThemeToDocument, applyWallpaperVisualSettings, getHue, getStoredWallpaperMode,
	setWavesEnabled, setSakuraEnabled, setBannerTitleEnabled, setUltrawidePostLayout,
} from "../../utils/setting-utils";
import { getCarouselMode, setCarouselMode } from "../motion";
import { paintCardProgress, readPosition } from "../reading-position";
import { importLibrary, readLibrary, type Bookmark, type PageState } from "./library";
import type { ReadingEntry } from "./catalog";
import { shelf } from "./shelf";
import {
	groups, readProfile, selectedData, validFavorite,
	type Difference, type Group, type ReaderData, type Resolution,
} from "./transfer";

export async function snapshot(entries: ReadingEntry[]): Promise<ReaderData> {
	const { pages, marks } = await readLibrary();
	const articles = shelf(entries, pages, marks).map(row => ({
		path: row.path, favorite: row.favorite, later: row.later, visitedAt: row.visitedAt,
		position: readPosition(row.path) ?? undefined,
		marks: row.marks.map(({ type, anchor, time, label, note }) => ({ type, anchor, time, label, note })),
	}));
	return selectedData({
		format: "sevensnight.reader", version: 2, articles,
		music: { queue: favoritesKey, ids: [...readFavorites(favoritesKey)].filter(validFavorite) },
		settings: readProfile(localStorage),
	}, new Set(Object.keys(groups) as Group[]));
}

export function counts(data: ReaderData): Record<Group, number> {
	return {
		pages: data.articles.filter(a => a.favorite || a.later || a.visitedAt).length,
		progress: data.articles.filter(a => a.position).length,
		marks: data.articles.reduce((n, a) => n + (a.marks?.length ?? 0), 0),
		favorites: data.music?.ids.length ?? 0,
		settings: Object.keys(data.settings ?? {}).length,
	};
}

export function exportData(data: ReaderData, include: Set<Group>) {
	const blob = new Blob([JSON.stringify(selectedData(data, include), null, 2)], { type: "application/json" });
	if (blob.size > 32 * 1024 * 1024) throw new Error("备份超过 32 MB，请分组导出。");
	const link = document.createElement("a");
	link.href = URL.createObjectURL(blob);
	link.download = "SevensNight-阅读备份-" + new Date().toISOString().slice(0, 10) + ".json";
	link.dataset.noSwup = "";
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

export async function applyData(local: ReaderData, selected: Difference[], decisions: Map<Difference, Resolution>) {
	const values = new Map<string, string>();
	const pages: PageState[] = [], marks: Bookmark[] = [];
	const ids = new Set(local.music?.ids);
	for (const change of selected) {
		const decision = decisions.get(change);
		if (change.status !== "new" && !(change.status === "conflict" && decision && decision !== "keep")) continue;
		if (change.page) pages.push(change.page);
		if (change.mark) marks.push(decision === "combine" && change.combined
			? { ...change.mark, note: change.combined, time: Date.now() } : change.mark);
		if (change.favorite) ids.add(change.favorite);
		if (change.setting) values.set(change.setting.key, change.setting.value);
		if (change.position) values.set("reading:" + change.position.path, JSON.stringify(change.position.value));
	}
	const music = ids.size > (local.music?.ids.length ?? 0);
	if (music) {
		// Preserve any legacy local identities. Only the importer is restricted
		// to portable IDs; it must not erase an older player's private entries.
		for (const id of readFavorites(favoritesKey)) ids.add(id);
		values.set(favoritesKey, JSON.stringify([...ids]));
	}
	await importLibrary(pages, marks, values);

	// Update mounted widgets without reloading, reinitializing the player, or
	// navigating away from the current passage.
	if (music) {
		if (hasTemporaryFavorites(favoritesKey)) saveFavorites(favoritesKey, ids);
		window.dispatchEvent(new Event("music:favorites"));
	}
	const post = document.querySelector<HTMLElement>("#post-container");
	if (post && values.has("reading:" + post.dataset.articleUrl))
		post.dispatchEvent(new CustomEvent("study:progress"));
	paintCardProgress();
	document.dispatchEvent(new CustomEvent("study:progress-change"));
	const theme = values.get("theme");
	if (theme === "light" || theme === "dark") applyThemeToDocument(theme);
	if (values.has("hue")) document.documentElement.style.setProperty("--hue", String(getHue()));
	if (values.has("wallpaperMode"))
		window.dispatchEvent(new CustomEvent("wallpaper-mode-change", { detail: { mode: getStoredWallpaperMode() } }));
	if (values.has("carouselMode")) setCarouselMode(getCarouselMode());
	if (values.has("wavesEnabled")) setWavesEnabled(values.get("wavesEnabled") === "true");
	if (values.has("sakuraEnabled")) setSakuraEnabled(values.get("sakuraEnabled") === "true");
	if (values.has("bannerTitleEnabled")) setBannerTitleEnabled(values.get("bannerTitleEnabled") === "true");
	if (values.has("ultrawidePostLayout")) setUltrawidePostLayout(values.get("ultrawidePostLayout") === "true");
	if (values.has("blog:reading-settings")) document.dispatchEvent(new Event("reader:preferences"));
	if (selected.some(item => item.setting && values.has(item.setting.key))) {
		applyWallpaperVisualSettings();
		window.dispatchEvent(new Event("profile:preferences"));
	}
}
