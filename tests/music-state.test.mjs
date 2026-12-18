import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Keep the real store and replace browser, config and translation dependencies only.
const modules = {
	"@i18n/i18nKey": "export default { musicPlayerLoading: 'loading' }",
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
		if (!Object.hasOwn(modules, specifier)) return next(specifier, context);
		return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(modules[specifier]) };
	},
});
const { musicPlayerStore: store } = await import("../src/stores/musicPlayerStore.ts");
hooks.deregister();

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
