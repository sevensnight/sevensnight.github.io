import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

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
