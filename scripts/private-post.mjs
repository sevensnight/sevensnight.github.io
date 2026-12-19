import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import matter from "gray-matter";

// Keep the editor's original paths, but only commit the encrypted archive.
// The reader's password never participates in the archive encryption.
const post = "MT19937";
const sourceKey = "POST_SOURCE_KEY_MT19937";
const context = Buffer.from("sevensnight/private-post/v1/MT19937");
const ivSize = 12;
const tagSize = 16;
const files = ["MT19937.md", "1.png"];

function getKey(root, env) {
	const local = join(root, ".env.local");
	const value = env[sourceKey] ?? (
		existsSync(local) ? parseEnv(readFileSync(local, "utf8"))[sourceKey] : undefined
	);
	if (!value || !/^[\w-]{43}$/.test(value)) throw new Error("Missing or invalid " + sourceKey);
	return Buffer.from(value, "base64url");
}

function validate([markdown, cover]) {
	const { data, content } = matter(markdown.toString("utf8"));
	if (data.encrypted !== true || data.passwordEnv !== "POST_PASSWORD_MT19937" ||
		Object.hasOwn(data, "password") || !content.trim() || !cover.length) {
		throw new Error("Invalid private post or encryption settings");
	}
}

// AES-256-GCM. Bind the version and article identity to the authentication tag.
// The Markdown length precedes the Markdown and the original PNG bytes.
// No paths from the archive are used when writing files.
function seal(key, [markdown, cover]) {
	const iv = randomBytes(ivSize);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	cipher.setAAD(context);
	const size = Buffer.alloc(4);
	size.writeUInt32BE(markdown.length);
	const body = Buffer.concat([
		cipher.update(size), cipher.update(markdown), cipher.update(cover), cipher.final(),
	]);
	return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

function open(key, archive) {
	const nonce = archive.subarray(0, ivSize);
	const decipher = createDecipheriv("aes-256-gcm", key, nonce);
	decipher.setAAD(context);
	decipher.setAuthTag(archive.subarray(ivSize, ivSize + tagSize));
	const bytes = Buffer.concat([
		decipher.update(archive.subarray(ivSize + tagSize)), decipher.final(),
	]);
	const end = 4 + bytes.readUInt32BE();
	const data = [bytes.subarray(4, end), bytes.subarray(end)];
	validate(data);
	return data;
}

// Catch accidental bundle imports and leaked environment values before upload.
// Do not include matched data, paths or parser diagnostics in public logs.
function verifyOutput(root, env, [markdown, cover]) {
	const local = join(root, ".env.local");
	const settings = existsSync(local) ? parseEnv(readFileSync(local, "utf8")) : {};
	const password = env.POST_PASSWORD_MT19937 ?? settings.POST_PASSWORD_MT19937;
	if (!password?.trim()) throw new Error("Missing post password");
	const source = matter(markdown.toString("utf8"));
	const markers = [password, env[sourceKey] ?? settings[sourceKey], cover, source.content.trim()];
	if (source.data.description) markers.push(source.data.description);
	const dist = join(root, "dist");
	const index = readFileSync(join(dist, post, "index.html"), "utf8");
	if (!index.includes('id="password-protection"') || !index.includes('data-encrypted="true"') ||
		!index.includes("data-post-payload=")) {
		throw new Error("Missing locked page");
	}
	for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const bytes = readFileSync(join(entry.parentPath, entry.name));
		if (markers.some(value => value && bytes.includes(value))) {
			throw new Error("Private data found in output");
		}
	}
}

export function privatePost(action, root = process.cwd(), env = process.env) {
	const folder = join(root, "src/content/posts", post);
	const sources = files.map(name => join(folder, name));
	const archive = join(root, "private-posts", post + ".enc");
	const present = sources.map(file => existsSync(file));
	if (action === "verify" || (action === "prepare" && present.every(Boolean))) {
		const data = sources.map(file => readFileSync(file));
		validate(data);
		if (action === "verify") verifyOutput(root, env, data);
		return;
	}

	const key = getKey(root, env);
	if (action === "pack") {
		const data = sources.map(file => readFileSync(file));
		validate(data);
		if (existsSync(archive)) {
			const previous = open(key, readFileSync(archive));
			if (previous.every((value, i) => value.equals(data[i]))) return;
		}
		const bytes = seal(key, data);
		if (!open(key, bytes).every((value, i) => value.equals(data[i]))) {
			throw new Error("Archive round trip failed");
		}
		mkdirSync(dirname(archive), { recursive: true });
		const temp = archive + "." + randomBytes(8).toString("hex") + ".tmp";
		writeFileSync(temp, bytes, { flag: "wx", mode: 0o600 });
		renameSync(temp, archive);
		return;
	}
	if (action !== "restore" && action !== "prepare") throw new Error("Unknown operation");
	const data = open(key, readFileSync(archive));
	if (sources.some((file, i) => present[i] && !readFileSync(file).equals(data[i]))) {
		throw new Error("Restore would overwrite a locally edited private post");
	}
	mkdirSync(folder, { recursive: true });
	for (const [i, file] of sources.entries()) {
		if (!present[i]) writeFileSync(file, data[i], { mode: 0o600, flag: "wx" });
	}
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	try {
		privatePost(process.argv[2]);
		console.log("[private-post] Verified " + post);
	} catch {
		// A YAML parser error may contain part of the original document.
		console.error(process.argv[2] === "verify"
			? "[private-post] Check the build secret, locked article and published files before deployment."
			: "[private-post] Check the source key, archive and local edits. No existing source was replaced.");
		process.exitCode = 1;
	}
}
