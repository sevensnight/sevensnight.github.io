import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Keep the real store and replace browser, config and translation dependencies only.
const modules = {
	"@i18n/i18nKey": "export default { musicPlayerLoading: 'loading', musicPlayerErrorPlaylist: 'error' }",
	"@i18n/translation": "export const i18n = key => key",
	"@/config": "export const musicPlayerConfig = {enable: true, mode: 'meting', id: 'test', meting_api: '/meting/:id'}",
	"@/utils/asset-url": "export const resolveAssetUrl = url => url",
	"@/components/widgets/music-player/constants": `
		export const DEFAULT_COVER_URL = "", DEFAULT_SONG = {url: ""},
		LOCAL_PLAYLIST = [], SKIP_ERROR_DELAY = 0, STORAGE_KEY_VOLUME = "volume";
	`,
};
const hooks = registerHooks({
	resolve(specifier, context, next) {
		if (specifier === "@/components/widgets/music-player/queue-key")
			return next("../components/widgets/music-player/queue-key.ts", context);
		if (specifier === "../../../config/musicConfig") specifier = "@/config";
		if (specifier === "@/components/widgets/music-player/playlist-source")
			return next("../components/widgets/music-player/playlist-source.ts", context);
		if (specifier === "@/utils/music-catalog")
			return next("../../../utils/music-catalog.ts", context);
		if (specifier === "./now-playing") return next("./now-playing.ts", context);
		if (!Object.hasOwn(modules, specifier)) return next(specifier, context);
		return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(modules[specifier]) };
	},
});
const { musicPlayerStore: store, favoritesKey } = await import("../src/stores/musicPlayerStore.ts");
const { musicPlayerConfig: config } = await import("@/config");
hooks.deregister();

test("播放器与阅读备份沿用原歌单的收藏键", () => {
	assert.equal(favoritesKey, ["blog:music", config.mode, config.server, config.type, config.id, "favorites"].join(":"));
});

test("歌单只请求一次，播放前不读音频，进度事件复用只读曲目列表", async (t) => {
	globalThis.window = new EventTarget();
	globalThis.document = new EventTarget();
	globalThis.Audio = class extends EventTarget {
		pause() {}
		load() {}
		play() { this.dispatchEvent(new Event("play")); }
		removeAttribute() {}
	};
	t.after(() => {
		store.destroy();
		delete globalThis.Audio;
		delete globalThis.window;
		delete globalThis.document;
	});
	const request = t.mock.method(globalThis, "fetch", async () => Response.json([
		null, { url: " " }, { name: "first", url: "/a.mp3" }, { name: "second", url: "/b.mp3" },
	]));
	assert.equal(store.getAudio(), null);
	await Promise.all([store.initialize(), store.initialize()]);
	const first = store.getState();
	const audio = store.getAudio();
	assert.equal(request.mock.callCount(), 1);
	assert.equal(audio.preload, "none");
	assert.equal(audio.src, undefined);
	assert.equal(first.playlist.length, 2);
	assert.equal(first.currentSong.title, "first");
	assert.ok(Object.isFrozen(first.playlist) && Object.isFrozen(first.playlist[0]));
	store.toggle();
	assert.equal(audio.src, "/a.mp3");
	audio.currentTime = 3;
	audio.dispatchEvent(new Event("timeupdate"));
	const progress = store.getState();
	assert.equal(progress.currentTime, 3);
	assert.equal(progress.isPlaying, true);
	assert.equal(progress.playlist, first.playlist);
	assert.equal(first.currentTime, 0);
});

async function player(t, makeTracks) {
	const storage = new Map();
	globalThis.localStorage = {
		getItem: (key) => storage.get(key) ?? null,
		setItem: (key, value) => storage.set(key, value),
	};
	globalThis.window = new EventTarget();
	globalThis.document = new EventTarget();
	globalThis.Audio = class extends EventTarget {
		paused = true;
		currentTime = 0;
		readyState = 0;
		duration = 60;
		pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
		load() { this.readyState = 0; }
		play() {
			this.paused = false;
			this.dispatchEvent(new Event("play"));
			this.readyState = 2;
			this.dispatchEvent(new Event("loadedmetadata"));
			this.dispatchEvent(new Event("playing"));
			return Promise.resolve();
		}
		removeAttribute() { this.src = undefined; }
	};
	const handlers = {};
	Object.defineProperty(navigator, "mediaSession", { configurable: true, value: {
		setActionHandler(name, handler) { handlers[name] = handler; },
	} });
	t.mock.method(globalThis, "fetch", async () => Response.json(makeTracks()));
	t.after(() => {
		store.destroy();
		delete navigator.mediaSession;
		delete globalThis.localStorage;
		delete globalThis.Audio;
		delete globalThis.window;
		delete globalThis.document;
	});
	await store.initialize();
	return { storage, handlers };
}

const tracks = () => [1, 2, 3, 4].map((id) => ({
	id, name: "title-" + id, artist: "artist", duration: 60,
	url: "/song/" + id + "?temporary-url=1", lrc: "/song/" + id + ".lrc",
}));

test("刷新后按曲目身份还原，没有自动播放或保留临时音源地址", async (t) => {
	let reverse = false;
	const { storage, handlers } = await player(t, () => reverse ? tracks().reverse() : tracks());
	store.playIndex(2);
	store.seek(23);
	store.setVolume(0.42);
	store.setVolume(0);
	store.toggleMute();
	assert.equal(store.getState().volume, 0.42);
	assert.equal(store.getAudio().muted, false);
	store.toggleMode();
	store.pause();
	assert.equal(store.getState().currentSong.lyrics, "/song/3.lrc");
	assert.ok([...storage.values()].every((item) => !item.includes("temporary-url")));
	store.destroy();
	reverse = true;
	await store.initialize();
	const state = store.getState();
	assert.equal(state.currentSong.id, 3);
	assert.equal(state.currentIndex, 1);
	assert.equal(state.currentTime, 23);
	assert.equal(state.isRepeating, 1);
	assert.equal(state.isPlaying, false);
	assert.equal(store.getAudio().src, undefined);
	store.seek(33);
	assert.equal(store.getAudio().src, undefined);
	store.play();
	assert.equal(store.getAudio().currentTime, 33);
	handlers.seekbackward({ seekOffset: 5 });
	assert.equal(store.getState().currentTime, 28);
	handlers.nexttrack();
	assert.equal(store.getState().currentSong.id, 2);
	handlers.pause();
	assert.equal(store.getState().willAutoPlay, false);
	store.destroy();
	assert.equal(handlers.play, null);
});

test("系统暂停或音频焦点被抢占后，一次点击即可继续播放", async (t) => {
	await player(t, tracks);
	store.play();
	const audio = store.getAudio();
	audio.dispatchEvent(new Event("waiting"));
	audio.pause();
	assert.equal(store.getState().willAutoPlay, false);
	assert.equal(store.getState().isPlaying, false);
	assert.equal(store.getState().isLoading, false);
	store.toggle();
	assert.equal(store.getState().isPlaying, true);
	assert.equal(store.getState().currentIndex, 0);
});

test("按顺序播完停止，单曲和列表循环按对应模式重播", async (t) => {
	await player(t, tracks);
	store.playIndex(3);
	const end = () => store.getAudio().dispatchEvent(new Event("ended"));
	end();
	assert.equal(store.getState().isPlaying, false);
	assert.equal(store.getState().currentIndex, 3);
	store.toggleMode();
	store.play();
	end();
	assert.equal(store.getState().currentIndex, 3);
	assert.equal(store.getState().isPlaying, true);
	store.toggleMode();
	end();
	assert.equal(store.getState().currentIndex, 0);
	assert.equal(store.getState().isPlaying, true);
});

test("随机播放上一首回到真实历史，当前轮播放完之前不重复", async (t) => {
	await player(t, tracks);
	store.toggleShuffle();
	store.play();
	const played = [store.getState().currentIndex];
	for (let i = 0; i < 3; i++) {
		store.next();
		played.push(store.getState().currentIndex);
	}
	assert.equal(new Set(played).size, 4);
	store.prev();
	assert.equal(store.getState().currentIndex, played[2]);
	store.next();
	assert.equal(store.getState().currentIndex, played[3]);
});

test("迟到的播放失败结果不会干扰下一首，暂停会取消跳过定时器", async (t) => {
	await player(t, tracks);
	const audio = store.getAudio();
	let reject;
	const failed = new Promise((_, fail) => { reject = fail; });
	const play = audio.play;
	audio.play = () => failed;
	store.play();
	audio.play = play;
	store.next();
	reject(new Error("stale"));
	await Promise.resolve();
	assert.equal(store.getState().showError, false);
	assert.equal(store.getState().isPlaying, true);
	audio.error = new Error("offline");
	audio.dispatchEvent(new Event("error"));
	store.pause();
	await new Promise((resolve) => setTimeout(resolve, 15));
	assert.equal(store.getState().currentIndex, 1);
	assert.equal(store.getState().willAutoPlay, false);
});

test("浏览器拒绝播放后不因任意点击而自动重试", async (t) => {
	await player(t, tracks);
	const play = t.mock.method(store.getAudio(), "play", async () => { throw new DOMException("denied", "NotAllowedError"); });
	store.play();
	await Promise.resolve();
	document.dispatchEvent(new Event("click"));
	assert.equal(play.mock.callCount(), 1);
	assert.equal(store.getState().isLoading, false);
	assert.equal(store.getState().isPlaying, false);
	assert.equal(store.getState().autoplayFailed, true);
});

function filteredMode(t) {
	const original = { ...config };
	Object.assign(config, { freeOnly: true, id: "321", server: "netease", type: "playlist", meting_api: "/meting/:type/:id" });
	t.after(() => {
		for (const key of Object.keys(config)) delete config[key];
		Object.assign(config, original);
	});
}

const approved = (...ids) => ({
	version: 1, playlistId: "321",
	tracks: ids.map(id => ({ id, title: "曲目" + id, artist: "歌手", pic: "", duration: 60 })),
});

test("筛选模式只取本站歌单，失效的历史选择不会进入播放、随机或恢复队列", async (t) => {
	filteredMode(t);
	let list = approved(1, 2, 3);
	await player(t, () => list);
	assert.equal(globalThis.fetch.mock.callCount(), 1);
	assert.equal(store.getAudio().src, undefined);
	store.playIndex(1);
	store.seek(29);
	store.destroy();
	list = approved(1, 3);
	await store.initialize();
	const state = store.getState();
	assert.deepEqual(state.playlist.map(s => s.id), [1, 3]);
	assert.equal(state.currentTime, 0);
	assert.equal(state.currentSong.id, 1);
	assert.equal(state.currentSong.officialUrl, "https://music.163.com/song?id=1");
	assert.equal(state.currentSong.lyrics, "/meting/song/1");
	assert.equal(state.isPlaying, false);
	assert.equal(store.getAudio().src, undefined);
	store.toggleShuffle();
	store.next();
	assert.equal(store.getState().currentSong.id, 3);
	assert.equal(store.getAudio().src, "https://music.163.com/song/media/outer/url?id=3.mp3");
	store.prev();
	assert.equal(store.getState().currentSong.id, 1);
	assert.deepEqual(globalThis.fetch.mock.calls.map(c => c.arguments[0]), ["/music/playlist.json", "/music/playlist.json"]);
});

test("原始歌单、错误歌单及空歌单都不会回退到未经筛选的远程列表，重试可恢复", async (t) => {
	filteredMode(t);
	let value = tracks();
	await player(t, () => value);
	assert.equal(store.getState().playlist.length, 0);
	for (value of [{ ...approved(4), playlistId: "999" }, approved(1, 1), approved(-5), approved()]) {
		await store.retryPlaylist();
		assert.equal(store.getState().playlist.length, 0);
		assert.equal(store.getAudio().src, undefined);
		assert.equal(store.getState().isLoading, false);
	}
	assert.equal(store.getState().errorMessage, "");
	value = approved(4);
	await store.retryPlaylist();
	assert.equal(store.getState().currentSong.id, 4);
	assert.equal(store.getState().isPlaying, false);
	assert.ok(globalThis.fetch.mock.calls.every(c => c.arguments[0] === "/music/playlist.json"));
});
