import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import {
	canPlayInFull,
	collectFreeTracks,
	prepareMusic,
	verifyMusicSnapshot,
} from "../scripts/prepare-music.mjs";
import { getLyrics } from "../src/components/widgets/music-player/lyrics.ts";
import { musicPlayerConfig } from "../src/config/musicConfig.ts";
import { isMusicCatalog } from "../src/utils/music-catalog.ts";

const song = (id, fee = 8) => ({
	id,
	fee,
	st: 0,
	name: `track-${id}`,
	dt: 123456,
	ar: [{ name: "A" }, { name: "B" }],
	al: { picUrl: "http://p1.music.126.net/cover.jpg" },
});
const rights = (id, fee = 8) => ({
	id,
	fee,
	st: 0,
	code: 0,
	pl: 128000,
	fl: 128000,
});
const detail = (ids) => ({
	playlist: {
		id: 42,
		trackCount: ids.length,
		trackIds: ids.map((id) => ({ id })),
		tracks: [song(ids[0])],
	},
});
const config = {
	enable: true,
	freeOnly: true,
	mode: "meting",
	server: "netease",
	type: "playlist",
	id: "42",
};

test("仅收录匿名可完整播放的曲目，标准音质允许播放时保留", () => {
	for (const cost of [0, 8]) assert.ok(canPlayInFull(song(1, cost), rights(1)));
	for (const patch of [
		{ fee: 1 },
		{ fee: 4 },
		{ fee: 16 },
		{ fee: undefined },
		{ st: -200 },
		{ id: 2 },
		{ freeTrialInfo: { end: 30 } },
	]) {
		assert.equal(canPlayInFull({ ...song(1), ...patch }, rights(1)), false);
		assert.equal(canPlayInFull(song(1), { ...rights(1), ...patch }), false);
	}
	assert.equal(
		canPlayInFull({ ...song(1), noCopyrightRcmd: {} }, rights(1)),
		false,
	);
	assert.equal(canPlayInFull(song(1), null), false);
	for (const patch of [
		{ cs: true },
		{ pl: 0 },
		{ fl: 0 },
		{ pl: "128000" },
		{ fl: undefined },
		{ code: 403 },
		{ preSell: true },
		{ freeTrialPrivilege: { resConsumable: true } },
		{ freeTrialPrivilege: { userConsumable: true } },
	])
		assert.equal(canPlayInFull(song(1), { ...rights(1), ...patch }), false);
});

test("按完整 ID 列表分批获取，按 ID 匹配乱序权限，保持原始顺序且不输出被过滤的元数据", async () => {
	const order = Array.from({ length: 104 }, (_, index) => 104 - index);
	const batches = [];
	const request = async (url) => {
		assert.equal(url.origin, "https://music.163.com");
		if (url.pathname.includes("playlist")) return detail([...order, 5]);
		const ids = JSON.parse(url.searchParams.get("c")).map((item) => item.id);
		batches.push(ids.length);
		return {
			songs: ids.map((id) => song(id, id === 101 ? 4 : 8)).reverse(),
			privileges: ids
				.filter((id) => id !== 3)
				.map((id) => rights(id, id === 1 ? 1 : 8)),
		};
	};
	const { catalog, counts } = await collectFreeTracks("42", request);
	assert.deepEqual(batches, [100, 4]);
	assert.deepEqual(counts, { total: 104, vip: 1, paid: 1, unavailable: 1 });
	assert.deepEqual(
		catalog.tracks.map((t) => t.id),
		order.filter((id) => ![101, 1, 3].includes(id)),
	);
	assert.deepEqual(catalog.tracks[0], {
		id: 104,
		title: "track-104",
		artist: "A / B",
		duration: 123,
		pic: "https://p1.music.126.net/cover.jpg?param=160y160",
	});
	assert.doesNotMatch(
		JSON.stringify(catalog),
		/"track-(?:101|1|3)"|privileges|trackIds|noCopyrightRcmd|fee/,
	);
});

async function musicFixture(t) {
	const folder = await mkdtemp(join(tmpdir(), "music-filter-"));
	t.after(() => rm(folder, { recursive: true, force: true }));
	const dir = pathToFileURL(`${folder}/`);
	const file = new URL("music/playlist.json", dir);
	await mkdir(new URL("./", file));
	return { dir, file };
}

test("接口异常仅可沿用同一歌单的已筛选快照，切换歌单及本地播放不会混用", async (t) => {
	const { dir, file } = await musicFixture(t);
	const warnings = [];
	const log = {
		info() {},
		warn(message) {
			warnings.push(message);
		},
	};
	const offline = async () => {
		throw new Error("offline");
	};
	await assert.rejects(prepareMusic(config, dir, log, offline), /offline/);
	await prepareMusic(config, dir, log, async (url) =>
		url.pathname.includes("playlist")
			? detail([1, 2])
			: { songs: [song(1), song(2, 1)], privileges: [rights(1), rights(2, 1)] },
	);
	const filtered = await readFile(file, "utf8");
	assert.equal(JSON.parse(filtered).tracks.length, 1);
	await prepareMusic(config, dir, log, offline);
	await prepareMusic(config, dir, log, async () => ({
		playlist: { ...detail([1]).playlist, trackCount: 2 },
	}));
	assert.equal(warnings.length, 2);
	await assert.rejects(
		prepareMusic({ ...config, id: "123" }, dir, log, offline),
		/offline/,
	);
	for (const change of [
		{ mode: "local" },
		{ enable: false },
		{ freeOnly: false },
		{ server: "other" },
		{ type: "song" },
	]) {
		await prepareMusic({ ...config, ...change }, dir, log, () =>
			assert.fail("不应请求歌单"),
		);
	}
	assert.equal(await readFile(file, "utf8"), filtered);
});

test("全部受限时产生空歌单，不恢复旧曲目", async () => {
	const { catalog } = await collectFreeTracks("42", async (url) =>
		url.pathname.includes("playlist")
			? detail([7])
			: { songs: [song(7, 1)], privileges: [rights(7, 1)] },
	);
	assert.deepEqual(catalog.tracks, []);
	assert.ok(isMusicCatalog(catalog, "42"));
});

test("构建原样保留本地筛选的歌单及顺序，不再按构建机所在地重新筛选", async (t) => {
	const { dir, file } = await musicFixture(t);
	const { catalog } = await collectFreeTracks(config.id, async (url) =>
		url.pathname.includes("playlist")
			? detail([3, 2, 1])
			: {
					songs: [song(1), song(2, 1), song(3)],
					privileges: [rights(1), rights(2, 1), rights(3)],
				},
	);
	const original = JSON.stringify(catalog, null, 2);
	await writeFile(file, original);
	const log = { info: t.mock.fn() };
	await verifyMusicSnapshot(config, dir, log);
	assert.equal(await readFile(file, "utf8"), original);
	assert.match(log.info.mock.calls[0].arguments[0], /2 首/);
});

test("构建拒绝缺失、损坏或 ID 不匹配的清单，其他播放模式不依赖快照", async (t) => {
	const { dir, file } = await musicFixture(t);
	await verifyMusicSnapshot({ ...config, mode: "local" }, dir);
	await verifyMusicSnapshot({ ...config, freeOnly: false }, dir);
	await assert.rejects(verifyMusicSnapshot(config, dir), /update-music/);
	for (const content of [
		"{",
		JSON.stringify({ version: 1, playlistId: "123", tracks: [] }),
		JSON.stringify({ version: 1, playlistId: config.id, tracks: [song(1)] }),
	]) {
		await writeFile(file, content);
		await assert.rejects(verifyMusicSnapshot(config, dir), /update-music/);
		assert.equal(await readFile(file, "utf8"), content);
	}
});

test("发布歌单与站点配置相符，只有播放和展示需要的字段", async (t) => {
	const config = musicPlayerConfig;
	if (
		!config.enable ||
		!config.freeOnly ||
		config.mode !== "meting" ||
		config.server !== "netease" ||
		config.type !== "playlist"
	)
		return t.skip();
	const file = new URL("../public/music/playlist.json", import.meta.url);
	const catalog = JSON.parse(await readFile(file, "utf8"));
	assert.ok(isMusicCatalog(catalog, config.id));
	assert.deepEqual(Object.keys(catalog).sort(), [
		"playlistId",
		"tracks",
		"version",
	]);
	for (const entry of catalog.tracks)
		assert.deepEqual(Object.keys(entry).sort(), [
			"artist",
			"duration",
			"id",
			"pic",
			"title",
		]);
});

test("点开歌词才请求已选单曲，最多跟随一次歌词地址，仍支持原来的直接歌词", async (t) => {
	const controller = new AbortController();
	globalThis.location = { origin: "https://example.test" };
	t.after(() => {
		delete globalThis.location;
	});
	const request = t.mock.method(globalThis, "fetch", async (url, options) => {
		assert.equal(options.credentials, "omit");
		assert.equal(options.signal, controller.signal);
		if (url.pathname === "/single")
			return Response.json([{ lrc: "https://example.test/words" }]);
		if (url.pathname === "/loop")
			return Response.json([{ lrc: "https://example.test/loop" }]);
		return new Response("[00:00.12]测试");
	});
	const expected = [{ time: 0.12, text: "测试" }];
	assert.deepEqual(
		await getLyrics("[00:00.12]测试", controller.signal),
		expected,
	);
	assert.equal(request.mock.callCount(), 0);
	assert.deepEqual(await getLyrics("/single", controller.signal), expected);
	assert.deepEqual(await getLyrics("/single", controller.signal), expected);
	assert.equal(request.mock.callCount(), 2);
	assert.deepEqual(await getLyrics("/loop", controller.signal), []);
	assert.equal(request.mock.callCount(), 4);
});
