import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const avatar = fileURLToPath(new URL("../src/assets/images/avatar.png", import.meta.url));
const output = new URL("../public/favicon/", import.meta.url);
await mkdir(output, { recursive: true });

for (const size of [64, 32, 16]) {
	const path = fileURLToPath(new URL(`avatar-${size}.png`, output));
	await sharp(avatar)
		.resize(size, size, { fit: "contain", background: "transparent" })
		.png()
		.toFile(path);
	console.log(`${size}×${size}  ${path}`);
}
