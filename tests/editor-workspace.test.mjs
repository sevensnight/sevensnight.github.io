import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createMedia } from "../scripts/admin/resources.mjs";
import { articleAsset } from "../scripts/admin/article-frame.mjs";
import { renderArticle } from "../scripts/admin/render.mjs";
import { createPublisher } from "../scripts/admin/publish.mjs";
import {
	checkable,
	checkDeployment,
	checkLinks,
	publicAddress,
	probe,
} from "../scripts/admin/link-check.mjs";
import { servePreview } from "../scripts/admin/build-preview.mjs";

function fixture(t) {
	const tmp = realpathSync.native(tmpdir());
	const base = mkdtempSync(join(tmp, "sn-workspace-"));
	const root = join(base, "blog");
	mkdirSync(root);
	t.after(() => {
		assert.equal(dirname(realpathSync.native(base)), tmp);
		rmSync(base, { recursive: true, force: true });
	});
	const git = (...args) =>
		execFileSync("git", args, {
			cwd: root,
			windowsHide: true,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		}).trim();
	const write = (path, value) => {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), value);
	};
	git("init", "-q", "-b", "main");
	git("config", "user.name", "Test");
	git("config", "user.email", "test@example.invalid");
	git("config", "commit.gpgSign", "false");
	git("config", "core.autocrlf", "false");
	git("config", "core.hooksPath", join(base, "hooks"));
	return { root, base, write, git, read: path => readFileSync(join(root, path), "utf8") };
}
const postPath = "src/content/posts/trip/index.md";
const contents = [
	"---",
	"title: 旅行手记",
	"published: 2025-11-03",
	'image: "/images/a.png"',
	"---",
	'![leaf](/images/a.png?size=2 "caption")',
	"[data](/assets/md/info.csv#sheet)",
	"`![do not edit](/images/a.png)`",
	"```md",
	"[inline](/images/a.png)",
	"```",
	"",
].join("\r\n");
function assets(t) {
	const fx = fixture(t);
	const { root, base, write, git } = fx;
	write(postPath, contents);
	const png = readFileSync(new URL("../public/favicon/avatar-64.png", import.meta.url));
	write("public/images/a.png", png);
	write("public/images/copy.png", png);
	write("public/assets/md/info.csv", "a,b\n1,2\n");
	write("public/assets/home/system.png", png);
	write("public/images/MT19937/protected.png", png);
	git("add", "--", "public", "src");
	git("commit", "-qm", "fixture");
	const dispatch = createMedia(root, join(base, "backup"));
	const scan = () => dispatch({ action: "resources" });
	const plan = (selection, operation = "rename") =>
		dispatch({ action: "resourcePlan", operation, selection, prefix: "summer" });
	const apply = ({ token }) => dispatch({ action: "resourceApply", token, confirm: true });
	const undo = async () =>
		dispatch({ action: "resourceUndo", id: (await scan()).history[0].id, confirm: true });
	return { ...fx, scan, plan, apply, undo, dispatch };
}

test("studio scans references, protects code examples, rewrites batches and safely undoes", async t => {
	const { root, scan, plan, apply, undo, read, write, dispatch } = assets(t);
	const { items } = await scan();
	assert.equal(items.length, 4);
	const row = items.find(i => i.path.endsWith("a.png"));
	const csv = items.find(i => i.path.endsWith(".csv"));
	assert.equal(row.refs.length, 2);
	assert.equal(row.same.length, 2);
	assert.equal(items.filter(i => i.unused).length, 1);
	await assert.rejects(plan([items.find(i => i.locked)]));
	const review = await plan([row, csv]);
	await assert.rejects(dispatch({ action: "resourceApply", token: review.token }));
	assert.equal(read(postPath), contents);
	await apply(review);
	assert.match(read(postPath), /image: "\/images\/summer-01\.png"/);
	assert.match(read(postPath), /summer-01\.png\?size=2 "caption"/);
	assert.match(read(postPath), /summer-02\.csv#sheet/);
	assert.equal(read(postPath).split("/images/a.png").length, 3);
	assert.ok(!existsSync(join(root, row.path)));
	await undo();
	assert.equal(read(postPath), contents);
	assert.ok(existsSync(join(root, row.path)));
	const fresh = (await scan()).items.find(i => i.path === row.path);
	const pending = await plan([fresh]);
	write(postPath, contents + "external");
	await assert.rejects(apply(pending));
	assert.equal(read(postPath), contents + "external");
	assert.equal((await scan()).history.length, 0);
});

test("album-owned images remain read-only even if a scan finds no static reference", async t => {
	const { write, scan, plan } = assets(t);
	const name = "public/images/albums/island/cover.png";
	write(name, readFileSync(new URL("../public/favicon/avatar-64.png", import.meta.url)));
	const row = (await scan()).items.find(item => item.path === name);
	assert.ok(row.locked);
	assert.equal(row.unused, false);
	await assert.rejects(plan([row], "remove"));
});

test("trash, historical downloads and smaller WebP files use versioned backups", async t => {
	const { root, scan, plan, apply, undo, read, write } = assets(t);
	const path = "public/assets/md/info.csv";
	const select = async path => (await scan()).items.find(item => item.path === path);
	unlinkSync(join(root, path));
	assert.equal((await select(path)).missing, true);
	await apply(await plan([await select(path)], "restore"));
	assert.equal(read(path), "a,b\n1,2\n");
	await apply(await plan([await select(path)], "remove"));
	assert.ok(!existsSync(join(root, path)));
	await undo();
	assert.equal(read(path), "a,b\n1,2\n");
	const source = "public/images/a.png";
	await apply(await plan([await select(source)], "optimize"));
	assert.match(read(postPath), /images\/a\.webp/);
	write(postPath, "---\ntitle: edited\n---\nchanged");
	await assert.rejects(undo());
	assert.ok(existsSync(join(root, "public/images/a.webp")));
	assert.ok(!existsSync(join(root, source)));
});

test("formal preview shares math, code, image and callout plugins without live URLs or scripts", async t => {
	const { root } = fixture(t);
	const body = [
		"## 标题",
		"公式 $x^2$",
		":::tip\n文字\n:::",
		"```js\nconst x = 1\n```",
		"![a](./a.png)\n![b](./b.png)",
		'<script>alert(1)</script><img src="https://example.invalid/a" onerror="bad()">',
		'<a href="/api">链接</a>',
	].join("\n\n");
	const { html, styles } = await renderArticle(root, body);
	for (const token of [
		"katex",
		"expressive-code",
		"bdm-tip",
		"image-grid",
		"data-image=",
		`data-source-offset="${body.indexOf(String.fromCharCode(96).repeat(3) + "js")}"`,
	])
		assert.ok(html.includes(token), token);
	assert.ok(styles.includes("expressive-code"));
	assert.doesNotMatch(html, /<script|onerror|(?:href|src)=|example\.invalid|<iframe/i);
});

test("preview keeps quoted SVG masks and isolates theme CSS from math and editor styles", t => {
	const { root, write } = fixture(t);
	const mask = "url(\"data:image/svg+xml,%3Cpath fill='var(--primary)'/%3E\")";
	write(
		"dist/_astro/Markdown.example.css",
		".note{mask-image:" +
			mask +
			"}.old{background:url(https://example.invalid/old.png)}.later{display:grid}",
	);
	const asset = url => articleAsset(root, url, { setHeader() {}, end: body => body });
	const theme = asset("/article-theme.css");
	assert.ok(theme.includes(mask));
	assert.ok(theme.trimEnd().endsWith(".later{display:grid}"));
	assert.doesNotMatch(theme, /example\.invalid/);
	assert.ok(asset("/article-frame.css").includes(".katex-mathml"));
	assert.ok(asset("/article-frame").includes('href="/article-theme.css"'));
});

test("publish plans bind versions and preserve unrelated staged files", async t => {
	const { root, write, git } = fixture(t);
	write(postPath, contents);
	write("src/data/test.ts", "export const test = 1;\n");
	git("add", "src");
	git("commit", "-qm", "initial");
	const action = createPublisher(root);
	const tree = () => action({ action: "publishFiles" });
	const plan = async () => {
		const { files, head } = await tree();
		return action({
			action: "publishPlan",
			operation: "commit",
			selection: files.filter(i => i.path === postPath || i.path.endsWith("notes.txt")),
			head,
			message: "旅行手记",
		});
	};
	write("src/data/test.ts", "export const test = 2;\n");
	git("add", "--", "src/data/test.ts");
	write(postPath, contents + "2");
	write("public/assets/md/notes.txt", "tea");
	write("src/data/.env.local", "DO_NOT_SHOW=dummy");
	const example = ["password", "do-not-share-this"].join(": ");
	write("src/data/example.txt", example);
	write("tests/browser/check_sample.py", "print('fixture')");
	write("tests/browser/check_blocked.py", example);
	write("src/stale.py", "print('unexpected')");
	write("src/content/posts/another.md", "---\ntitle: draft\ndraft: true\n---\nDraft only");
	const { files } = await tree();
	const blockedExample = files.find(row => row.path.endsWith("example.txt"));
	assert.ok(blockedExample.reason);
	assert.equal(files.find(row => row.path.endsWith("check_sample.py")).reason, "");
	assert.ok(files.find(row => row.path.endsWith("check_blocked.py")).reason);
	assert.ok(files.find(row => row.path.endsWith("stale.py")).reason);
	assert.ok(files.find(row => row.path.endsWith("another.md")).reason);
	assert.ok(files.find(row => row.path.endsWith(".env.local")).reason);
	assert.ok(!JSON.stringify(files).includes("do-not-share-this"));
	await assert.rejects(action({ action: "publishDiff", path: blockedExample.path }));
	const row = files.find(row => row.path === postPath);
	const diff = await action({ action: "publishDiff", path: row.path, stamp: row.stamp });
	assert.equal(diff.before, contents);
	assert.equal(diff.after, contents + "2");
	const first = await plan();
	const layout = (path, token = first.token) => action({ action: "publishLayout", path, token });
	assert.ok((await layout(postPath)).source.endsWith("2"));
	await assert.rejects(layout(postPath, "expired"), /失效/);
	await assert.rejects(layout("src/content/posts/other/index.md"), /待提交/);
	await assert.rejects(layout("src/content/posts/../other/index.md"));
	const apply = ({ token }) =>
		action({ action: "publishApply", operation: "commit", token, confirm: true });
	await assert.rejects(action({ action: "publishApply", operation: "commit", token: first.token }));
	write(postPath, contents + "3");
	await assert.rejects(apply(first));
	const second = await plan();
	await apply(second);
	await assert.rejects(apply(second));
	assert.equal(git("diff", "--cached", "--name-only"), "src/data/test.ts");
	assert.equal(git("show", "HEAD:" + postPath), contents + "3");
	assert.equal(git("show", "HEAD:public/assets/md/notes.txt"), "tea");
	assert.equal(git("show", "HEAD:src/data/test.ts"), "export const test = 1;");
	await assert.rejects(
		action({ action: "publishPlan", head: git("rev-parse", "HEAD"), operation: "push" }),
	);
});

test("push review checks every outgoing commit even when a sensitive file was removed later", async t => {
	const { root, write, git } = fixture(t);
	write(postPath, contents);
	git("add", "src");
	git("commit", "-qm", "initial");
	// Offline only. Set the tracking ref locally and never apply a push.
	git("remote", "add", "origin", "https://github.com/sevensnight/sevensnight.github.io.git");
	git("update-ref", "refs/remotes/origin/main", "HEAD");
	write(postPath, contents + "a");
	git("commit", "-qam", "travel");
	const publish = createPublisher(root);
	const review = () =>
		publish({ action: "publishPlan", operation: "push", head: git("rev-parse", "HEAD") });
	const plan = await review();
	assert.deepEqual(plan.files, [postPath]);
	assert.equal(plan.hashes.length, 1);
	write(postPath, contents + "unpublished");
	const check = await publish({ action: "publishLayout", path: postPath, token: plan.token });
	assert.ok(check.source.endsWith("a"));
	assert.ok(!check.source.includes("unpublished"));
	write(postPath, contents + "a");
	write("src/data/example.txt", ["password", "sample-value"].join(": "));
	git("add", "--", "src/data/example.txt");
	git("commit", "-qm", "fixture");
	unlinkSync(join(root, "src/data/example.txt"));
	git("commit", "-qam", "clean");
	await assert.rejects(review(), /敏感信息/);
});

test("external checks ignore nonpublic targets, credentials and untrusted redirects", async t => {
	const { root, write } = fixture(t);
	for (const address of [
		"127.0.0.1",
		"10.0.0.1",
		"192.168.1.8",
		"169.254.169.254",
		"::1",
		"::ffff:127.0.0.1",
		"2001:db8::1",
		"fe80::1",
	])
		assert.equal(publicAddress(address), false);
	const auth = new URL("https://site.org");
	auth.username = "demo";
	auth.password = "x";
	for (const url of [
		"file:///tmp/dummy",
		auth.href,
		"https://site.org/?token=1",
		"http://127.1",
		"https://site.org:8000",
		"https://site.org/song.mp3",
	])
		assert.equal(checkable(url), undefined);
	let sent = false;
	const test = await probe(
		"https://blog.org/",
		async () => [{ address: "10.0.0.1", family: 4 }],
		() => {
			sent = true;
		},
	);
	assert.equal(sent, false);
	assert.equal(test.state, "skip");
	write(
		postPath,
		contents +
			"\n[A](https://blog.org/a#top) [B](https://blog.org/a) [C](https://blog.org/b?token=redacted)",
	);
	const available = async () => ({ state: "ok", reason: "HTTP 200" });
	const links = await checkLinks(root, available);
	assert.equal(links.results.length, 1);
	assert.equal(links.skipped, 1);
	const mock = async (_, args) =>
		args[0] === "list"
			? [{ databaseId: 51 }]
			: {
					headSha: "12345678901234567",
					conclusion: "failure",
					jobs: [{ name: "Build", steps: [{ name: "Lint", conclusion: "failure" }] }],
				};
	const status = await checkDeployment(root, mock, available);
	assert.equal(status.jobs[0].steps[0].name, "Lint");
	assert.equal(status.pages.length, 0);
});

test("built site serves only dist over a separate loopback origin", async t => {
	const { root, write } = fixture(t);
	write("dist/index.html", "ok");
	write("package.json", "{}");
	const preview = await servePreview(root);
	t.after(preview.close);
	assert.equal(await (await fetch(preview.url)).text(), "ok");
	for (const path of ["package.json", "api", "%2e%2e%2fpackage.json"])
		assert.equal((await fetch(preview.url + path)).status, 404);
});

test("backlinks resolve aliases, skip outside origins, retain paragraph anchors and omit inline code", async () => {
	const { buildBacklinks } = await import("../src/utils/backlinks.ts");
	const { readingKey } = await import("../src/utils/reading-key.mjs");
	const { parseCodeAnchor } = await import("../src/utils/reading-anchor.ts");
	const sources = [
		{ url: "/target/", paths: ["/old/"], title: "目标", html: "" },
		{
			url: "/a/",
			paths: [],
			title: "来源",
			html: '<p>引用 <a href="/old/#one" data-content-link-kind="internal" id="cite-x">旧址</a><code>example</code></p><p><a data-content-link-kind="internal" href="/target/">again</a></p>',
		},
		{
			url: "/b/",
			paths: [],
			title: "无关",
			html: '<a href="https://other.invalid/target/" data-content-link-kind="internal">其他</a>',
		},
	];
	const graph = buildBacklinks(sources, new URL("https://example.invalid"));
	assert.deepEqual(graph.get("/target/"), [{ title: "来源", url: "/a/#cite-x", excerpt: "引用 旧址" }]);
	const key = readingKey("sample");
	assert.deepEqual(parseCodeAnchor("#code-" + key + "-2-L4-L13"), { key, index: 1, start: 4, end: 13 });
	for (const invalid of ["#code-foo-L0", "#code-x-L8-L4", "#code-'-L2", "#code-x-L100000000"])
		assert.equal(parseCodeAnchor(invalid), undefined);
});

test("a confirmed title edit rewrites only unambiguous wiki links and preserves aliases", async t => {
	const { root, read, write } = fixture(t);
	const { getPost, savePost, linkedTitles } = await import("../scripts/admin/posts.mjs");
	write(postPath, contents);
	const other = "src/content/posts/photo/index.md";
	const body = "---\ntitle: 相册\npublished: 2025-11-04\n---\n[[旅行手记#湖畔|清晨]]\n\n`[[旅行手记]]`";
	write(other, body);
	const post = getPost(root, "trip/index.md");
	post.data.title = "秋游";
	await assert.rejects(savePost(root, post));
	assert.equal(read(postPath), contents);
	const result = await linkedTitles(root, post.id);
	assert.deepEqual(result.titles, ["相册"]);
	await savePost(root, { ...post, linkStamp: result.stamp });
	assert.equal(read(other), body.replace("旅行手记#", "trip/index#"));
});
