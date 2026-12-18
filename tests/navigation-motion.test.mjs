import assert from "node:assert/strict";
import { test } from "node:test";
import { createSearch } from "../src/components/organisms/navigation/pagefind.ts";
import { bannerMedia, observeMotion } from "../src/scripts/motion.ts";

test("Pagefind 只按需初始化一次，已失效的输入跳过索引和详情请求", async () => {
	const queries = [];
	const details = [];
	let loads = 0;
	const search = createSearch(async () => {
		loads++;
		return {
			async search(query) {
				queries.push(query);
				return { results: [{ data: async () => {
					details.push(query);
					return { url: query };
				} }] };
			},
		};
	});
	assert.equal(loads, 0);
	const first = new AbortController();
	const second = new AbortController();
	const stale = search("a", first.signal);
	first.abort();
	const current = search("ab", second.signal);
	assert.deepEqual(await stale, []);
	assert.deepEqual(await current, [{ url: "ab" }]);
	const third = new AbortController();
	const pending = search("abc", third.signal);
	await Promise.resolve();
	third.abort();
	assert.deepEqual(await pending, []);
	assert.equal(loads, 1);
	assert.deepEqual(queries, ["ab", "abc"]);
	assert.deepEqual(details, ["ab"]);
});

test("Pagefind 加载失败后允许重新尝试", async () => {
	let failed = false;
	const search = createSearch(async () => {
		if (!failed) {
			failed = true;
			throw new Error("offline");
		}
		return { search: async () => ({ results: [] }) };
	});
	const { signal } = new AbortController();
	await assert.rejects(search("a", signal), /offline/);
	assert.deepEqual(await search("b", signal), []);
});

test("手机及平板非首页不下载隐藏横幅，首页恢复响应式选图", () => {
	assert.equal(bannerMedia("mobile", false), "not all");
	assert.equal(bannerMedia("desktop", false), "(min-width: 1280px)");
	assert.equal(bannerMedia("mobile", true), "(max-width: 767px)");
	assert.equal(bannerMedia("desktop", true), "(min-width: 768px)");
});

test("组件离屏或切换后台时停止动画，并响应减少动态效果的实时切换", (t) => {
	const media = new EventTarget();
	media.matches = false;
	const doc = new EventTarget();
	doc.hidden = false;
	let observe;
	let disconnected = false;
	globalThis.document = doc;
	globalThis.window = { matchMedia: () => media };
	globalThis.IntersectionObserver = class {
		constructor(callback) { observe = (visible) => callback([{ isIntersecting: visible, intersectionRatio: Number(visible) }]); }
		observe() {}
		disconnect() { disconnected = true; }
	};
	t.after(() => {
		delete globalThis.document;
		delete globalThis.window;
		delete globalThis.IntersectionObserver;
	});

	const events = [];
	const stop = observeMotion({}, (...args) => events.push(args));
	observe(true);
	doc.hidden = true;
	doc.dispatchEvent(new Event("visibilitychange"));
	doc.hidden = false;
	doc.dispatchEvent(new Event("visibilitychange"));
	media.matches = true;
	media.dispatchEvent(new Event("change"));
	observe(false);
	stop();
	media.dispatchEvent(new Event("change"));
	doc.dispatchEvent(new Event("visibilitychange"));
	assert.deepEqual(events, [[true, false], [false, false], [true, false], [true, true], [false, true]]);
	assert.equal(disconnected, true);
});
