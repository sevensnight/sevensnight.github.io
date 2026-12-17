import assert from "node:assert/strict";
import { test } from "node:test";
import { initTabTitle } from "../src/scripts/tab-title.ts";

test("快速切换标签页后恢复当前文章标题，换页不会被旧定时器覆盖", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const doc = new EventTarget();
	doc.title = "首页";
	initTabTitle(doc);
	const change = (hidden) => {
		doc.hidden = hidden;
		doc.dispatchEvent(new Event("visibilitychange"));
	};

	doc.title = "文章一";
	change(true);
	assert.match(doc.title, /你去哪了/);
	change(false);
	assert.match(doc.title, /你肥来啦/);
	change(true);
	change(false);
	t.mock.timers.tick(2000);
	assert.equal(doc.title, "文章一");

	change(true);
	change(false);
	doc.dispatchEvent(new Event("swup:visit:start"));
	doc.title = "文章二";
	t.mock.timers.tick(2000);
	assert.equal(doc.title, "文章二");
	change(true);
	doc.title = "文章三";
	change(false);
	assert.equal(doc.title, "文章三");
});
