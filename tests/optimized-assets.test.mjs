import assert from "node:assert/strict";
import { test } from "node:test";
import { addCollection, generateIcon } from "@iconify/svelte/dist/offline-functions";
import { imagePath } from "../scripts/post-images.mjs";
import { svelteIconSets } from "../src/plugins/astro-icon-include.mjs";

test("文章缩略图只处理 public/images 的本地静态 JPEG 和 PNG 文件", () => {
	const path = "/images/文章 1/照片,2.PNG";
	assert.equal(imagePath(path), path.slice(1));
	assert.equal(imagePath(encodeURI(path)), path.slice(1));
	assert.equal(imagePath("/images/a.jpeg"), "images/a.jpeg");
	for (const url of [
		"/images/../x.jpg", "/images/%2E%2E/x.png", "/images/%5Ctest.jpg",
		"/images/invalid%.jpg", "/images/post.jpg?v=2", "/images/animation.gif",
		"https://blog.test/images/1.jpg", "/_astro/cover.jpg", "/assets/md/order.csv",
	]) {
		assert.equal(imagePath(url), undefined, url);
	}
});

test("交互组件的图标子集在离线模式下可以直接生成 SVG", () => {
	const sets = svelteIconSets();
	for (const set of sets) addCollection(set);
	for (const name of [
		"material-symbols:search", "material-symbols:format-list-bulleted",
		"material-symbols:play-arrow", "material-symbols:progress-activity", "mdi:pin",
	]) {
		const icon = generateIcon({ icon: name });
		assert.ok(icon?.svg && icon.body, name);
	}
	for (const { prefix, icons, aliases } of sets) {
		for (const name of Object.keys({ ...icons, ...aliases })) {
			assert.ok(generateIcon({ icon: prefix + ":" + name })?.body, name);
		}
	}
});
