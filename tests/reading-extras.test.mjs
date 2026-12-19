import assert from "node:assert/strict";
import { test } from "node:test";
import {
	hasTemporaryFavorites,
	readFavorites,
	saveFavorites,
} from "../src/components/widgets/music-player/favorites.ts";
import {
	requestResume,
	takeResumeRequest,
	unfinishedPosts,
} from "../src/scripts/reading-position.ts";
import { markdownRows } from "../src/utils/table-markdown.ts";

function storage(t, name) {
	const previous = Object.getOwnPropertyDescriptor(globalThis, name);
	const data = new Map();
	const value = {
		getItem: (key) => data.get(key) ?? null,
		setItem: (key, raw) => data.set(key, raw),
		removeItem: (key) => data.delete(key),
	};
	Object.defineProperty(globalThis, name, { configurable: true, value });
	t.after(() => {
		if (previous) Object.defineProperty(globalThis, name, previous);
		else delete globalThis[name];
	});
	return value;
}

test("只展示当前筛选内未读完的公开文章，兼容旧进度并按最近阅读排序", (t) => {
	const local = storage(t, "localStorage");
	const posts = [
		"/old/",
		"/private/",
		"/finished/",
		"/new/",
		"/新/",
		"/empty/",
		"/broken/",
	].map((url) => ({ url, canResume: url !== "/private/" }));
	posts.push(
		{ url: "https://example.net/new/", canResume: true },
		{ url: "https://[", canResume: true },
	);
	const save = (path, percent, savedAt) =>
		local.setItem(
			"reading:" + encodeURI(path),
			JSON.stringify({ heading: "", ratio: 0.25, percent, savedAt }),
		);
	save("/old/", 45);
	save("/private/", 28, 1000);
	save("/finished/", 100, 50);
	save("/outside/", 40, 60);
	save("/new/", 73, 20);
	save("/新/", 66, 30);
	save("/empty/", 0, 40);
	local.setItem("reading:/broken/", "{");
	const get = t.mock.method(local, "getItem");
	const matches = unfinishedPosts(posts, "https://example.org");
	assert.deepEqual(
		matches.map(({ path, percent }) => [path, percent]),
		[
			["/%E6%96%B0/", 66],
			["/new/", 73],
			["/old/", 45],
		],
	);
	assert.equal(
		get.mock.calls.some((call) => call.arguments[0] === "reading:/private/"),
		false,
	);
});

test("归档里的续读请求只匹配本次目标，过期或跳往其他页面即作废", (t) => {
	const session = storage(t, "sessionStorage");
	const now = t.mock.method(Date, "now", () => 1000);
	requestResume("/one/");
	assert.equal(takeResumeRequest("/one/"), true);
	assert.equal(takeResumeRequest("/one/"), false);
	requestResume("/one/");
	assert.equal(takeResumeRequest("/other/"), false);
	assert.equal(takeResumeRequest("/one/"), false);
	requestResume("/one/");
	now.mock.mockImplementation(() => 31000);
	assert.equal(takeResumeRequest("/one/"), false);
	session.setItem("blog:continue-once", "{");
	assert.equal(takeResumeRequest("/one/"), false);
	assert.equal(session.getItem("blog:continue-once"), null);
	session.setItem = session.getItem = () => {
		throw new Error("denied");
	};
	assert.doesNotThrow(() => requestResume("/one/"));
	assert.equal(takeResumeRequest("/one/"), false);
});

test("表格导出保留原顺序、分隔符、空白列与公式中的反斜线", () => {
	assert.equal(markdownRows([]), "");
	assert.equal(
		markdownRows([
			["A", "B", "C"],
			["a|b", "c\r\nd", ""],
			["$\\alpha$", "☺", "—"],
		]),
		"| A | B | C |\n| --- | --- | --- |\n| a\\|b | c<br>d |  |\n| $\\alpha$ | ☺ | — |",
	);
});

test("收藏使用独立的歌单键，能处理重复、损坏和受限存储", (t) => {
	const local = storage(t, "localStorage");
	local.setItem("a", '["id/1",42,"",null,"id/1","id/2"]');
	assert.deepEqual([...readFavorites("a")], ["id/1", "id/2"]);
	local.setItem("b", "{");
	assert.equal(readFavorites("b").size, 0);
	const ids = new Set(["id/12"]);
	assert.equal(saveFavorites("b", ids), true);
	assert.deepEqual([...readFavorites("b")], ["id/12"]);
	assert.equal(saveFavorites("b", new Set()), true);
	assert.equal(local.getItem("b"), null);
	const set = local.setItem;
	local.setItem = () => {
		throw new Error("denied");
	};
	assert.equal(saveFavorites("a", ids), false);
	assert.equal(hasTemporaryFavorites("a"), true);
	assert.deepEqual([...readFavorites("a")], ["id/12"]);
	local.setItem = set;
	assert.equal(saveFavorites("a", new Set(["id/3"])), true);
	assert.equal(hasTemporaryFavorites("a"), false);
	assert.deepEqual([...readFavorites("a")], ["id/3"]);
});
