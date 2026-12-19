import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const bannerSource = await readFile(
	new URL("../src/components/layout/Banner.astro", import.meta.url),
	"utf8",
);
const bannerSlides = await readFile(
	new URL("../src/components/layout/banner-slides.ts", import.meta.url),
	"utf8",
);
const mainGrid = await readFile(
	new URL("../src/layouts/MainGridLayout.astro", import.meta.url),
	"utf8",
);
const wallpaperSource = await readFile(
	new URL("../src/components/misc/FullscreenWallpaper.astro", import.meta.url),
	"utf8",
);
const wallpaperConfigSource = await readFile(
	new URL("../src/config/backgroundWallpaper.ts", import.meta.url),
	"utf8",
);
const siteConfigSource = await readFile(
	new URL("../src/config/siteConfig.ts", import.meta.url),
	"utf8",
);
const imageSource = await readFile(
	new URL("../src/components/atoms/Image/Image.astro", import.meta.url),
	"utf8",
);
const viewportImageSource = await readFile(
	new URL("../src/components/atoms/Image/ViewportImage.astro", import.meta.url),
	"utf8",
);
const imageSourceUtils = await readFile(
	new URL("../src/utils/image-source-utils.ts", import.meta.url),
	"utf8",
);
const musicConstants = await readFile(
	new URL(
		"../src/components/widgets/music-player/constants.ts",
		import.meta.url,
	),
	"utf8",
);
const musicCoverSource = await readFile(
	new URL(
		"../src/components/widgets/music-player/atoms/CoverImage.svelte",
		import.meta.url,
	),
	"utf8",
);

describe("Default image loading boundary", () => {
	it("uses media-qualified responsive sources for the first banner", () => {
		assert.match(bannerSource, /ViewportImage/);
		assert.match(bannerSlides, /bannerMedia\(kind, home \|\| index > 0\)/);
		assert.match(mainGrid, /slides\.desktop\[0\], slides\.mobile\[0\]/);
		assert.match(mainGrid, /slide\.media !== "not all" && <ViewportImage preloadOnly/);
		assert.match(viewportImageSource, /imagesrcset=\{sources\[0\]\.srcset\}/);
		assert.match(viewportImageSource, /imagesizes=\{sizes\}/);
		assert.match(bannerSource, /loading="lazy"[\s\S]*fetchpriority="low"/);
	});

	it("keeps inactive wallpaper requests low priority", () => {
		assert.match(wallpaperSource, /loading="lazy"/);
		assert.match(wallpaperSource, /fetchpriority="low"/);
		assert.doesNotMatch(wallpaperSource, /loading="eager"/);
		assert.doesNotMatch(wallpaperSource, /fetchpriority="high"/);
	});

	it("allows mirrored public assets to enter the Astro image pipeline", () => {
		assert.match(imageSource, /resolveImageMetadata/);
		assert.match(imageSource, /img && usePicture/);
		assert.match(
			imageSourceUtils,
			/if \(isRemoteImageSource\(src\)\) return src/,
		);
	});

	it("passes protocol-relative images through and emits the JPEG MIME type", () => {
		assert.match(imageSource, /const isRemote = isRemoteImageSource\(src\)/);
		assert.match(
			imageSource,
			/const isPublic = src\.startsWith\("\/"\) && !isRemote/,
		);
		assert.match(imageSource, /src={fullSrc}/);
		assert.doesNotMatch(imageSource, /url-utils/);
		assert.match(viewportImageSource, /format === "jpg" \? "jpeg" : format/);
		assert.match(
			viewportImageSource,
			/type={getImageMimeType\(source\.format\)}/,
		);
	});

	it("ships player-sized local music covers while leaving remote covers dynamic", async () => {
		assert.equal((musicConstants.match(/\.webp\?url/g) ?? []).length, 4);
		assert.match(musicConstants, /cover: dazbeeCover/);
		assert.doesNotMatch(musicCoverSource, /fetchpriority="high"/);

		for (const name of ["cl", "dazbee", "hitori", "xryx"]) {
			const path = new URL(
				`../src/assets/music/cover/${name}.webp`,
				import.meta.url,
			);
			const metadata = await sharp(fileURLToPath(path)).metadata();
			assert.ok((metadata.width ?? Number.POSITIVE_INFINITY) <= 192);
			assert.ok((metadata.height ?? Number.POSITIVE_INFINITY) <= 192);
		}
	});

	it("keeps existing default-image mirrors synchronized with public files", async () => {
		const activeConfigSource = `${siteConfigSource}\n${wallpaperConfigSource}`;
		const banners = new Set(activeConfigSource.match(/assets\/(?:desktop|mobile)-banner\/[\w.-]+\.webp/g));
		assert.ok(banners.size > 0);
		for (const relative of banners) {
			const publicFile = await readFile(new URL(`../public/${relative}`, import.meta.url));
			const mirroredFile = await readFile(new URL(`../src/assets/public/${relative}`, import.meta.url));
			assert.ok(mirroredFile.equals(publicFile), `${relative} mirror drifted`);
		}
	});
});
