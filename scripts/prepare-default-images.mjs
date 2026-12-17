import { cp, mkdir, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicAssets = resolve(projectRoot, "public", "assets");
const mirroredAssets = resolve(
	projectRoot,
	"src",
	"assets",
	"public",
	"assets",
);
const musicCoverOutput = resolve(
	projectRoot,
	"src",
	"assets",
	"music",
	"cover",
);

for (const directory of ["desktop-banner", "mobile-banner"]) {
	const targetDirectory = resolve(mirroredAssets, directory);
	await mkdir(targetDirectory, { recursive: true });
	const sourceDirectory = resolve(publicAssets, directory);
	for (const name of await readdir(sourceDirectory)) {
		if (/\.webp$/i.test(name)) {
			await cp(resolve(sourceDirectory, name), resolve(targetDirectory, name));
		}
	}
}

await mkdir(musicCoverOutput, { recursive: true });
const musicSources = await readdir(resolve(publicAssets, "music", "cover")).catch((error) => {
	if (error.code === "ENOENT") return [];
	throw error;
});
for (const name of ["cl", "dazbee", "hitori", "xryx"]) {
	if (!musicSources.includes(name + ".webp")) continue;
	const source = resolve(publicAssets, "music", "cover", `${name}.webp`);
	const target = resolve(musicCoverOutput, `${name}.webp`);
	const metadata = await sharp(source).metadata();

	if ((metadata.width ?? 0) <= 192 && (metadata.height ?? 0) <= 192) {
		await cp(source, target);
	} else {
		await sharp(source)
			.resize(192, 192, { fit: "cover", position: "centre" })
			.webp({ quality: 85 })
			.toFile(target);
	}
}

console.log("Prepared mirrored banners and player-sized music covers.");
