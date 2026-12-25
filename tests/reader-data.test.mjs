import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePosition } from "../src/scripts/reading-position.ts";
import { compareData, readProfile, selectedData, validFavorite, validSetting } from "../src/scripts/study/transfer.ts";

const origin = "http://localhost:3000";
const catalog = [{ title: "海边", paths: ["/sea/", "/ocean/"] }];
const mark = { anchor: "walk", time: 100, type: "heading", label: "散步", note: "本机" };
const data = {
	format: "sevensnight.reader", version: 2,
	articles: [{ path: "/sea/", favorite: true, visitedAt: 600, marks: [mark],
		position: { heading: "walk", ratio: 0.5, percent: 30 } }],
	music: { queue: "test", ids: ["id/1"] },
	settings: { hue: "137", theme: "light" },
};
const compare = (input, local = data) => compareData(input, local, catalog, origin, parsePosition);
test("选择性导出不会携带未勾选的数据", () => {
	const subset = selectedData(data, new Set(["marks"]));
	assert.deepEqual(subset.articles, [{ path: "/sea/", marks: [mark] }]);
	assert.equal(subset.music, undefined);
	assert.equal(subset.settings, undefined);
	assert.deepEqual(selectedData(data, new Set(["settings"])).articles, []);
	assert.ok(compare(data).every(item => item.status === "duplicate"));
});
test("原版 JSON 支持文章别名，旧百分比进度与新版位置可以共存", () => {
	const list = compare({ version: 1, articles: [
		{ url: "https://sevensnight.github.io/ocean/", progress: 72, marks: [mark], later: true, visitedAt: 500 },
		{ url: "https://unrelated.invalid/sea/", marks: [mark] },
		{ url: "https://sevensnight.github.io/deleted/" },
	] });
	assert.equal(list.filter(item => item.status === "unavailable").length, 2);
	assert.deepEqual(list.find(item => item.page).page, { path: "/sea/", favorite: true, later: true, visitedAt: 600 });
	const progress = list.find(item => item.position);
	assert.equal(progress.status, "conflict");
	assert.equal(progress.position.value.byPercent, true);
	assert.equal(progress.position.value.percent, 72);
	assert.equal(list.find(item => item.mark).status, "duplicate");
});
test("按文章和锚点判断笔记冲突，同一划线不会重复导入", () => {
	const incoming = { ...mark, note: "另一台设备", id: "foreign" };
	const first = { ...mark, type: "passage", anchor: "passage-abc.0.0-abc.0.2-dd" };
	const plan = compare({ ...data, articles: [{ path: "/ocean/", marks: [incoming, first, first] }] });
	const conflict = plan.find(d => d.status === "conflict");
	assert.equal(conflict.mark.id, "/sea/#walk");
	assert.equal(conflict.combined, "本机\n\n另一台设备");
	assert.deepEqual(plan.filter(d => d.group === "marks").map(d => d.status), ["conflict", "new", "duplicate"]);
	assert.equal(data.articles[0].marks[0].note, "本机");
});
test("同文新旧链接保留各自的新笔记，反复导入已经合并的内容不会追加文本", () => {
	const incoming = { ...mark, note: "来自备份" };
	const second = { ...mark, type: "code", anchor: "code-abc-L2-L7" };
	const plan = compare({ ...data, articles: [
		{ path: "/sea/", favorite: true, marks: [incoming], position: { heading:"", ratio:0, percent:25, savedAt:4 } },
		{ path: "/ocean/", later: true, marks: [second, { ...second, anchor: "code-abc-L7-L2" }],
			position: { heading:"", ratio:0, percent:32, savedAt:5 } },
	]}, { articles: [{ path: "/sea/", marks: [{ ...mark, note:"本机\n\n来自备份" }] }] });
	assert.deepEqual(plan.filter(d => d.group === "marks").map(d => d.status), ["duplicate","new","invalid"]);
	assert.ok(plan.find(d => d.page)?.page.later && plan.find(d => d.page)?.page.favorite);
	assert.equal(plan.find(d => d.position)?.position.value.percent, 32);
});
test("只处理支持的设置和当前歌单，不接受任意存储键、链接或无效记录", () => {
	const input = { ...data, articles: [
		{ path: "/sea/", marks: [{ ...mark, note: "a".repeat(6001) }, { ...mark, type: "passage", anchor: "bad" }] },
		{ path: "//site.invalid/sea/" }],
		music: { queue: "other", ids: ["id/9"] }, settings: { custom: "x", hue: "-1", theme: "dark" } };
	const diff = compare(input);
	assert.equal(diff.filter(item => item.status === "invalid").length, 5);
	assert.equal(diff.filter(item => item.status === "conflict").length, 1);
	assert.equal(validFavorite("https://site.invalid/audio.mp3"), false);
	assert.equal(validFavorite("id/2"), true);
	assert.equal(validSetting("overlayOpacity", "NaN"), undefined);
	assert.equal(validSetting("hue", "361"), undefined);
	assert.deepEqual(readProfile({ getItem: key => key === "hue" ? "77" : "untrusted" }), { hue: "77" });
	assert.throws(() => compare({ version: 2, articles: [] }), /备份/);
	assert.throws(() => compare({ format: "sevensnight.draft", version: 1, articles: [] }), /备份/);
});
