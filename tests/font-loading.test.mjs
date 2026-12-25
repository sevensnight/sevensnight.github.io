import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import {
	pageCharacters,
	partitionFont,
	unicodeRanges,
} from "../scripts/subset-cjk.mjs";

const astroConfig = await readFile(
	new URL("../astro.config.mjs", import.meta.url),
	"utf8",
);
const layoutSource = await readFile(
	new URL("../src/layouts/Layout.astro", import.meta.url),
	"utf8",
);
const mainStyles = await readFile(
	new URL("../src/styles/main.css", import.meta.url),
	"utf8",
);
const configTypes = await readFile(
	new URL("../src/types/config.ts", import.meta.url),
	"utf8",
);
const fontModeSource = await readFile(
	new URL("../src/utils/fontMode.ts", import.meta.url),
	"utf8",
);
const fontCheckSource = await readFile(
	new URL("../scripts/check-font-loading.mjs", import.meta.url),
	"utf8",
);

describe("Custom font loading boundary", () => {
	it("ships both local display fonts as complete WOFF2 files", async () => {
		for (const [sourceName, name] of [
			["Candy Beans.otf", "candy-beans.woff2"],
			["龚帆乐淘体.ttf", "gongfanletaoti.woff2"],
		]) {
			const source = await readFile(
				new URL(`../src/assets/fonts/${sourceName}`, import.meta.url),
			);
			const font = await readFile(
				new URL(`../src/assets/fonts/${name}`, import.meta.url),
			);
			assert.equal(font.subarray(0, 4).toString("ascii"), "wOF2");
			assert.equal(font.readUInt32BE(8), font.length);
			// The WOFF2 header records the reconstructed size, excluding stripped tables.
			assert.ok(font.readUInt32BE(16) > source.length * 0.9, `${name} was subset`);
			assert.ok(font.length < source.length);
			assert.ok(astroConfig.includes(`./src/assets/fonts/${name}`));
		}

		assert.doesNotMatch(astroConfig, /src: \[[^\]]+\.(?:otf|ttf)/);
	});

	it("uses Candy Beans for printable ASCII and falls back to 龚帆乐淘体", () => {
		assert.equal((astroConfig.match(/fallbacks: \[\]/g) ?? []).length, 2);
		assert.equal(
			(astroConfig.match(/optimizedFallbacks: false/g) ?? []).length,
			2,
		);
		assert.match(
			astroConfig,
			/name: "Candy Beans"[\s\S]*?weight: "800"[\s\S]*?unicodeRange: \["U\+0020-007E"\]/,
		);
		assert.match(astroConfig, /name: "龚帆乐淘体"[\s\S]*?weight: "800"/);

		const bodyIndex = mainStyles.indexOf("var(--font-body");
		const cjkIndex = mainStyles.indexOf("var(--font-cjk");
		assert.ok(bodyIndex >= 0 && cjkIndex > bodyIndex);
	});

	it("only renders Astro Font components when custom mode is enabled", () => {
		assert.match(astroConfig, /fonts:\s*customFontsEnabled\s*\?\s*\[/);
		assert.equal(
			(layoutSource.match(/customFontsEnabled\s*&&\s*<Font/g) ?? []).length,
			3,
		);
	});

	it("keeps code controls in the site font and code in monospace", async () => {
		const codeStyles = await readFile(
			new URL("../src/styles/expressive-code.css", import.meta.url),
			"utf8",
		);
		const pipeline = await readFile(new URL("../src/plugins/markdown-pipeline.mjs", import.meta.url), "utf8");
		assert.match(astroConfig, /expressiveCode\(codeOptions\(expressiveCodeConfig\)\)/);
		assert.match(pipeline, /uiFontFamily:\s*"var\(--font-sans\)"/);
		assert.match(pipeline, /codeFontFamily:\s*"var\(--font-jetbrains-mono,/);
		assert.match(codeStyles, /\.code-extra\s*\{[^}]*font-family:\s*inherit/);
		assert.match(
			codeStyles,
			/\.code-viewer \.frame > header button\s*\{[^}]*font:\s*inherit/,
		);
	});

	it("defaults older configurations without a font block to custom mode", () => {
		assert.match(configTypes, /font\?:\s*{\s*mode\?:\s*"custom" \| "system"/);
		assert.match(
			fontModeSource,
			/environmentMode\s*\?\?\s*config\.font\?\.mode\s*\?\?\s*"custom"/,
		);
	});

	it("checks the font files referenced by output instead of a fixed directory", () => {
		assert.match(fontCheckSource, /FONT_REFERENCE_PATTERN/);
		assert.match(fontCheckSource, /CUSTOM_FONT_VARIABLE_PATTERN/);
		assert.match(fontCheckSource, /referencedFontFiles/);
		assert.doesNotMatch(
			fontCheckSource,
			/join\(distDir,\s*"_astro",\s*"fonts"\)/,
		);
	});
});

describe("CJK font subsets", () => {
	it("includes later typewriter lines and form hints without bundling scripts or styles", () => {
		const points = pageCharacters(`<body>
			<mizuki-typewriter data-text='["松窗","疏雨"]'>松窗</mizuki-typewriter>
			<input placeholder="搜索"><p>&#x6d77;</p>
			<style>/*云*/</style><script>const title = "竹"</script>
		</body>`);
		for (const c of "松窗疏雨搜索海") assert.ok(points.has(c.codePointAt(0)));
		for (const c of "云竹") assert.ok(!points.has(c.codePointAt(0)));
	});

	it("covers each source codepoint once, including characters absent from the site", () => {
		const points = (text) => new Set(Array.from(text, (c) => c.codePointAt(0)));
		const all = points("松窗播放文章目录鹊𠮷");
		const faces = partitionFont(
			Object.fromEntries([...all].map((cp, i) => [cp, i + 1])),
			points("松窗♬"),
			{ musicPlayerPlay: "播放", archive: "目录" },
			[points("窗文章"), points("文章目录")],
		);
		assert.deepEqual(new Set(faces[0]), points("松窗播放"));
		assert.deepEqual(new Set(faces.at(-1)), points("鹊𠮷"));
		assert.deepEqual(new Set(faces.flat()), all);
		assert.equal(faces.flat().length, all.size);
	});

	it("merges consecutive Unicode values without claiming gaps", () => {
		assert.equal(
			unicodeRanges([0x3001, 0x3002, 0x3005, 0x2000b]),
			"U+3001-3002,U+3005,U+2000B",
		);
	});
});
