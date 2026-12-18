import Key from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import { DEFAULT_COVER_URL } from "@/components/widgets/music-player/constants";
import { musicPlayerConfig } from "@/config";
import { isMusicCatalog } from "@/utils/music-catalog";
import type { Song } from "./types";

function convertMetingSong(song: Record<string, unknown>): Song {
	const name = typeof song.name === "string" ? song.name : undefined;
	const songTitle = typeof song.title === "string" ? song.title : undefined;
	const title = name ?? songTitle ?? i18n(Key.unknownSong);
	const artistField = typeof song.artist === "string" ? song.artist : undefined;
	const author = typeof song.author === "string" ? song.author : undefined;
	const artist = artistField ?? author ?? i18n(Key.unknownArtist);
	let dur = (song.duration as number | undefined) ?? 0;
	if (typeof dur === "string") {
		dur = Number.parseInt(dur, 10);
	}
	if (dur > 10000) {
		dur = Math.floor(dur / 1000);
	}
	if (!Number.isFinite(dur) || dur <= 0) {
		dur = 0;
	}

	const id = Number(song.id);
	const lyrics = song.lrc ?? song.lyric ?? song.lyrics;
	return {
		id: Number.isSafeInteger(id) && id > 0 ? id : 0,
		lyrics: typeof lyrics === "string" ? lyrics.trim() : undefined,
		title,
		artist,
		cover: (song.pic as string | undefined) || DEFAULT_COVER_URL,
		url: String(song.url).trim(),
		duration: dur,
	};
}

function metingUrl(api: string, server: string, type: string, id: string) {
	return api
		.replace(":server", server)
		.replace(":type", type)
		.replace(":id", id)
		.replace(":auth", "")
		.replace(":r", Date.now().toString());
}

export async function fetchOnlinePlaylist(
	api: string,
	server: string,
	type: string,
	id: string,
	signal?: AbortSignal,
): Promise<Song[]> {
	if (
		musicPlayerConfig.freeOnly &&
		server === "netease" &&
		type === "playlist"
	) {
		// Never request the raw playlist, including on retry. Only the approved
		// song ID is used for playback, the official link and optional lyrics.
		const response = await fetch("/music/playlist.json", {
			signal,
			cache: "no-cache",
			credentials: "omit",
		});
		if (!response.ok) throw new Error("歌单加载失败");
		const catalog: unknown = await response.json();
		if (!isMusicCatalog(catalog, id)) throw new Error("歌单校验失败");
		return catalog.tracks.map((song) => ({
			id: song.id,
			title: song.title,
			artist: song.artist || i18n(Key.unknownArtist),
			cover: song.pic || DEFAULT_COVER_URL,
			duration: song.duration,
			url: "https://music.163.com/song/media/outer/url?id=" + song.id + ".mp3",
			officialUrl: "https://music.163.com/song?id=" + song.id,
			lyrics: api ? metingUrl(api, server, "song", String(song.id)) : undefined,
		}));
	}

	if (!api) throw new Error("缺少 Meting API 地址");
	const response = await fetch(metingUrl(api, server, type, id), { signal });
	if (!response.ok) throw new Error("meting api error");
	const list: unknown = await response.json();
	if (!Array.isArray(list)) throw new Error("Invalid playlist");
	return list
		.filter((song) => typeof song?.url === "string" && song.url.trim())
		.map(convertMetingSong);
}
