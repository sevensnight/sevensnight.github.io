import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createDraftBackups } from "../scripts/admin/draft-backups.mjs";

function fixture(t) {
	const home = mkdtempSync(join(tmpdir(), "sn-draft-backups-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const repo = join(home, "site");
	mkdirSync(repo);
	const backup = createDraftBackups(repo, join(home, "vault"));
	const list = () => backup({ action: "backupList" });
	const image = { name: "photo-123456789abcdeff.webp", type: "image/png",
		data: readFileSync(new URL("../public/favicon/avatar-64.png", import.meta.url)).toString("base64") };
	const entry = { key: randomUUID(), time: Date.now(), data: { title: "风景", draft: true }, body: "清晨", files: [image] };
	return { repo, list, backup, entry, image, save: (value, checkpoint = true) =>
		backup({ action: "backupSave", entry: value, checkpoint }) };
}

test("私稿备份离开仓库，检查点复用原始图片，选择版本可在新浏览器还原", async t => {
	const { list, save, repo, image, entry, backup } = fixture(t);
	const { assets } = await save(entry);
	const ref = { name: image.name, type: image.type, hash: assets[0] };
	await save({ ...entry, body: "午后", files: [ref], time: entry.time + 5 }, false);
	await save({ ...entry, body: "傍晚", files: [ref], time: entry.time + 10 }, false);
	const { drafts, directory } = await list();
	assert.equal(drafts.length, 1);
	assert.equal(drafts[0].versions.length, 2);
	assert.equal(readdirSync(join(directory, entry.key)).filter(file => file.endsWith(".blob")).length, 1);
	assert.deepEqual(readdirSync(repo), []);
	const restore = async id => (await backup({ action: "backupRead", key: entry.key, id })).entry;
	const original = await restore(drafts[0].versions[1].id);
	assert.equal(original.body, "清晨");
	assert.deepEqual(original.files, [image]);
	assert.equal((await restore(drafts[0].versions[0].id)).body, "傍晚");
	const pack = { format: "sevensnight.draft", version: 1, entry: original };
	assert.deepEqual((await backup({ action: "backupInspect", pack })).entry.files, [image]);
	assert.equal((await list()).drafts[0].version, drafts[0].version);
});

test("只保留最近的版本，清理过期图片，过期操作不能移除新版本", async t => {
	const { save, list, entry, backup } = fixture(t);
	await save(entry);
	const { limit, drafts, directory } = await list();
	const key = entry.key;
	for (let i = 1; i <= limit + 1; i++)
		await save({ ...entry, body: String(i), time: entry.time + i, files: [] });
	const current = (await list()).drafts[0];
	assert.equal(current.versions.length, limit);
	assert.equal(readdirSync(join(directory, key)).length, limit + 1);
	await assert.rejects(backup({ action: "backupRemove", key, version: drafts[0].version }), /已更新/);
	await backup({ action: "backupRemove", key, version: current.version });
	assert.equal((await list()).drafts.length, 0);
});

test("拒绝路径穿越、错误 MIME、额外字段和已损坏的版本", async t => {
	const { list, entry, repo, save, backup, image } = fixture(t);
	await assert.rejects(createDraftBackups(repo, join(repo, "lost"))({ action: "backupList" }), /项目外/);
	await assert.rejects(save({ ...entry, key: "../other" }), /标识/);
	await assert.rejects(save({ ...entry, files: [{ ...image, type: "image/jpeg" }] }), /图片/);
	await assert.rejects(save({ ...entry, data: { ...entry.data, unsupported: "abc" } }), /字段/);
	await assert.rejects(save({ ...entry, postId: "../a.md" }), /文件名/);
	await save(entry);
	const { directory, drafts } = await list();
	const id = drafts[0].versions[0].id;
	writeFileSync(join(directory, entry.key, id + ".json"), "{}");
	await assert.rejects(save(entry), /损坏/);
	await assert.rejects(backup({ action: "backupRead", key: entry.key, id }), /损坏/);
	await assert.rejects(backup({ action: "backupRead", key: entry.key, id: "../x" }), /没有找到/);
	assert.deepEqual(readdirSync(repo), []);
});

test("重复备份校验文件，图片缺失时可从浏览器补回，损坏时报告而不覆盖", async t => {
	const { save, entry, image, list } = fixture(t);
	const { assets } = await save(entry);
	const { directory } = await list();
	const path = join(directory, entry.key, assets[0] + ".blob");
	const cached = { ...entry, files: [{ name: image.name, type: image.type, hash: assets[0] }] };
	unlinkSync(path);
	await assert.rejects(save(cached), /丢失/);
	await save(entry);
	assert.equal(readFileSync(path).toString("base64"), image.data);
	writeFileSync(path, "damaged");
	await assert.rejects(save(cached), /损坏/);
	await assert.rejects(save(entry), /损坏/);
	assert.equal(readFileSync(path, "utf8"), "damaged");
});
