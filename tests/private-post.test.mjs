import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { privatePost } from "../scripts/private-post.mjs";

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "private-post-test-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const source = join(root, "src/content/posts/MT19937");
	const md = join(source, "MT19937.md");
	const png = join(source, "1.png");
	const archive = join(root, "private-posts/MT19937.enc");
	const env = { POST_SOURCE_KEY_MT19937: randomBytes(32).toString("base64url") };
	const body = "---\nencrypted: true\npasswordEnv: POST_PASSWORD_MT19937\ndescription: private-example\n---\n# Sample private article\n";
	const cover = randomBytes(128);
	mkdirSync(source, { recursive: true });
	writeFileSync(md, body);
	writeFileSync(png, cover);
	return { root, env, md, png, body, cover, archive };
}

test("private Markdown and cover round-trip without including reader credentials", (t) => {
	const { root, env, md, png, archive, body, cover } = fixture(t);
	privatePost("pack", root, env);
	const sealed = readFileSync(archive);
	assert.ok(!sealed.includes("Sample private article") && !sealed.includes(cover));
	privatePost("pack", root, env);
	assert.deepEqual(readFileSync(archive), sealed);
	rmSync(md);
	rmSync(png);
	assert.throws(() => privatePost("prepare", root, {}));
	assert.throws(() => privatePost("restore", root, {
		POST_SOURCE_KEY_MT19937: randomBytes(32).toString("base64url"),
	}));
	assert.ok(!existsSync(md) && !existsSync(png));
	privatePost("restore", root, env);
	assert.equal(readFileSync(md, "utf8"), body);
	assert.deepEqual(readFileSync(png), cover);
	privatePost("prepare", root, {});
});

test("restore stops before touching local edits or unauthenticated data", (t) => {
	const { root, env, md, png, archive, body } = fixture(t);
	privatePost("pack", root, env);
	writeFileSync(md, body + "more");
	rmSync(png);
	assert.throws(() => privatePost("restore", root, env));
	assert.equal(readFileSync(md, "utf8"), body + "more");
	assert.ok(!existsSync(png));
	rmSync(md);
	const corrupt = readFileSync(archive);
	corrupt[corrupt.length - 1] ^= 1;
	writeFileSync(archive, corrupt);
	assert.throws(() => privatePost("restore", root, env));
	assert.ok(!existsSync(md) && !existsSync(png));
});

test("an unprotected original or a plaintext password is never packed", (t) => {
	const { root, env, md, archive, body } = fixture(t);
	for (const change of ["encrypted: false", "encrypted: true\npassword: example"]) {
		writeFileSync(md, body.replace("encrypted: true", change));
		assert.throws(() => privatePost("pack", root, env));
		assert.ok(!existsSync(archive));
	}
});

test("publication guard excludes private data from generated files", (t) => {
	const { root, env, cover, body } = fixture(t);
	const vars = { ...env, POST_PASSWORD_MT19937: "testing-reader-only" };
	const dist = join(root, "dist/MT19937");
	mkdirSync(dist, { recursive: true });
	const html = join(dist, "index.html");
	writeFileSync(html, "<article></article>");
	assert.throws(() => privatePost("verify", root, vars));
	writeFileSync(html, '<article data-encrypted="true"><div id="password-protection" data-post-payload="example"></div></article>');
	privatePost("verify", root, vars);
	assert.throws(() => privatePost("verify", root, {}));
	for (const value of [cover, body, "private-example", ...Object.values(vars)]) {
		writeFileSync(join(dist, "sample"), value);
		assert.throws(() => privatePost("verify", root, vars));
	}
});
