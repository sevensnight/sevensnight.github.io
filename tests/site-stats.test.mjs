import assert from "node:assert/strict";
import { test } from "node:test";

import { calculateWordCount } from "../src/utils/word-count.mjs";

test("display counts letters but reading time uses English words", () => {
	assert.equal(calculateWordCount("中文 Test 123").words, 6);
	assert.equal(calculateWordCount("Word ".repeat(400)).minutes, 2);
	assert.equal(calculateWordCount("文".repeat(700)).minutes, 2);
	assert.equal(calculateWordCount("").minutes, 1);
});

test("remark counts inline code and link text, excluding URLs and code blocks", async () => {
	const { remarkContent } = await import("../src/plugins/remark-content.mjs");
	const tree = {
		type: "root",
		children: [
			{
				type: "paragraph",
				children: [
					{ type: "text", value: "正文" },
					{ type: "inlineCode", value: "ABC" },
					{
						type: "link",
						url: "https://example.com",
						children: [{ type: "text", value: "链接" }],
					},
				],
			},
			{ type: "code", value: "excluded" },
		],
	};
	const file = { data: {} };
	remarkContent()(tree, file);
	assert.deepEqual(file.data.astro.frontmatter, {
		excerpt: "正文链接",
		words: 7,
		minutes: 1,
	});
});

function withStorage(t) {
	const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const cache = new Map();
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: { getItem: cache.get.bind(cache), setItem: cache.set.bind(cache) },
	});
	t.after(() => {
		if (original) Object.defineProperty(globalThis, "localStorage", original);
		else delete globalThis.localStorage;
	});
	return cache;
}

test("profile and sidebar share one request and preserve numeric and nested zeros", async (t) => {
	const cache = withStorage(t);
	const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
		if (url.includes("/share/")) {
			return Response.json({ websiteId: "test", token: "share-token" });
		}
		assert.equal(options.headers["x-umami-share-token"], "share-token");
		return Response.json({ pageviews: { value: 0 }, visitors: 0, visits: 2 });
	});
	const { getSiteStats } = await import("../src/utils/umami-stats.ts?widgets");
	const expected = { pageviews: 0, visitors: 0, visits: 2 };
	assert.deepEqual(await Promise.all([getSiteStats(), getSiteStats()]), [
		expected,
		expected,
	]);
	assert.equal(cache.size, 1);
	assert.ok(![...cache.values()][0].includes("share-token"));
	const reload = await import("../src/utils/umami-stats.ts?reload");
	assert.deepEqual(await reload.getSiteStats(), expected);
	assert.equal(fetch.mock.callCount(), 2);
	const later = Date.now() + 301_000;
	t.mock.method(Date, "now", () => later);
	assert.deepEqual(await reload.getSiteStats(), expected);
	assert.equal(fetch.mock.callCount(), 4);
});

test("network and payload errors never cache false zeros or block retries", async (t) => {
	const cache = withStorage(t);
	const results = [
		new Response(null, { status: 503 }),
		Response.json({ visitors: 0 }),
		Response.json({ pageviews: 7, visitors: 2, visits: 3 }),
	];
	t.mock.method(globalThis, "fetch", async (url) =>
		url.includes("/share/")
			? Response.json({ websiteId: "test", token: "token" })
			: results.shift(),
	);
	const { getSiteStats } = await import("../src/utils/umami-stats.ts?errors");
	await assert.rejects(getSiteStats(), /503/);
	await assert.rejects(getSiteStats(), /Invalid Umami count/);
	assert.equal(cache.size, 0);
	assert.deepEqual(await getSiteStats(), { pageviews: 7, visitors: 2, visits: 3 });
});
