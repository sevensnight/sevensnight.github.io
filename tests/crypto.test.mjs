import assert from "node:assert/strict";
import { test } from "node:test";
import { encryptContent, readPostPassword } from "../src/utils/crypto-utils.ts";
import { unlockInTab } from "../src/components/features/auth/post-session.ts";

function tab() {
	const values = new Map();
	return {
		getItem: (name) => values.get(name) ?? null,
		setItem: (name, value) => values.set(name, value),
		removeItem: (name) => values.delete(name),
		values,
	};
}

const password = "local-test-only";
const html = "<p>中文测试 &amp; HTML</p>";
const url = "/example/";

test("the production site encryptor and the browser unlocker interoperate", async () => {
	for (const sample of [html, "", "日本語 한글", "<p> &amp; &lt; > ' \" </p>"]) {
		const payload = encryptContent(sample, password);
		assert.equal(await unlockInTab(payload, url, undefined, password), sample);
	}
});

test("separate builds generate fresh salts, nonces and ciphertext", () => {
	const a = Buffer.from(encryptContent(html, password), "base64");
	const b = Buffer.from(encryptContent(html, password), "base64");
	assert.notDeepEqual(a.subarray(0, 16), b.subarray(0, 16));
	assert.notDeepEqual(a.subarray(16, 28), b.subarray(16, 28));
	assert.notDeepEqual(a.subarray(44), b.subarray(44));
});

test("missing, blank or unrelated secrets stop publication", () => {
	const key = "POST_PASSWORD_EXAMPLE";
	const read = name => name === key ? password : undefined;
	assert.equal(readPostPassword(key, read), password);
	for (const name of [undefined, "", "PUBLIC_KEY", "POST_SOURCE_KEY_EXAMPLE", "POST_PASSWORD_OTHER"]) {
		assert.throws(() => readPostPassword(name, read));
	}
	assert.throws(() => readPostPassword(key, () => "  "));
	assert.throws(() => encryptContent(html, ""));
});

test("an incorrect entry or changed payload never grants access", async () => {
	const payload = encryptContent(html, password);
	const storage = tab();
	await assert.rejects(unlockInTab(payload, url, storage, "unrelated-test-value"));
	const changed = Buffer.from(payload, "base64");
	changed[changed.length - 1] ^= 1;
	await assert.rejects(unlockInTab(changed.toString("base64"), url, storage, password));
	assert.equal(storage.values.size, 0);
});

test("a refresh reuses only the current page key, never the password", async () => {
	const payload = encryptContent(html, password);
	const storage = tab();
	storage.setItem("page-password-" + url, "legacy");
	assert.equal(await unlockInTab(payload, url, storage), undefined);
	assert.equal(storage.values.size, 0);
	assert.equal(await unlockInTab(payload, url, storage, password), html);
	assert.equal(storage.values.size, 1);
	assert.ok(!JSON.stringify([...storage.values]).includes(password));
	assert.equal(await unlockInTab(payload, url, storage), html);
	assert.equal(await unlockInTab(payload, "/other/", storage), undefined);
	assert.equal(await unlockInTab(encryptContent(html, password), url, storage), undefined);
	assert.equal(storage.values.size, 0);
});

test("a storage restriction or corrupted cache does not break the password form", async () => {
	const payload = encryptContent(html, password);
	const deny = () => { throw new Error("blocked"); };
	const storage = { getItem: deny, removeItem: deny, setItem: deny };
	assert.equal(await unlockInTab(payload, url, storage, password), html);
	const broken = tab();
	broken.setItem("blog:post-key:" + url, payload.slice(0, 24) + ":???");
	assert.equal(await unlockInTab(payload, url, broken), undefined);
	assert.equal(broken.values.size, 0);
	assert.equal(await unlockInTab(payload, url, { ...broken, setItem: deny }, password), html);
});
