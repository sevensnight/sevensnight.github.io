import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { EditorError, ensure, revision, safe, text } from "./files.mjs";
import { inventory } from "./resources.mjs";
import { getPost, postIssues, publicPostBody } from "./posts.mjs";
import { articleReferences } from "./references.mjs";

const run = promisify(execFile);
const repository = "sevensnight/sevensnight.github.io";
const protectedPath =
	/(?:^|\/)(?:\.|mt19937(?:[./]|$)|private(?:[./-]|$)|secrets?(?:[./-]|$)|credentials?(?:[./-]|$)|node_modules\/|tmp\/|dist\/|coverage\/|playwright-report\/|screenshots\/)|\.(?:key|pem|pfx|p12|jks|bak|tmp|log|env|cmd|bat|ps1|bundle|zip|swp|sqlite|db|enc|vault)$/i;
const contentFile = /\.(?:mdx?|astro|svelte|[cm]?[jt]s|styl|css|ya?ml|json|txt|csv|html)$/i;
const binary = /\.(?:jpe?g|png|webp|avif|gif|ico|woff2)$/i;
const sensitive =
	/(?:\b(?:password|passwd|secret|access[_-]?token|refresh[_-]?token|authorization|api[_-]?key|private[_-]?key|POST_(?:PASSWORD|SOURCE_KEY)_\w+)\b["']?\s*[:=]\s*["']?(?!null\b|false\b|true\b|undefined\b|process\.env\b|import\.meta\.env\b)[^\s"',}]{3,}|-----BEGIN (?:\w+ )?PRIVATE KEY-----|(?:github_pat_|gh[pousr]_|sk-[a-z]+-)[a-zA-Z0-9_-]{16,}|(?:https?:\/\/)[^@\s/]+:[^@\s/]+@)/i;
const approvedRemote =
	/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)sevensnight\/sevensnight\.github\.io(?:\.git)?$/i;
const execOptions = root => ({
	cwd: root,
	encoding: "utf8",
	windowsHide: true,
	timeout: 15000,
	maxBuffer: 8 * 1024 * 1024,
	env: {
		...process.env,
		GIT_NO_LAZY_FETCH: "1",
		GIT_TERMINAL_PROMPT: "0",
		GCM_INTERACTIVE: "Never",
		GH_PROMPT_DISABLED: "1",
	},
});
function git(root, ...args) {
	ensure(existsSync(join(root, ".git")), "当前目录没有 Git 仓库");
	try {
		return execFileSync("git", ["--no-optional-locks", "--literal-pathspecs", ...args], {
			...execOptions(root),
			stdio: ["ignore", "pipe", "pipe"],
		});
	} catch {
		throw new EditorError("无法完成 Git 操作，请在终端核对仓库状态");
	}
}
function optional(root, ...args) {
	try {
		return git(root, ...args).trim();
	} catch {
		return "";
	}
}
function policy(path) {
	if (protectedPath.test(path) || /[\\:]/.test(path) || [...path].some(char => char.charCodeAt(0) < 32)) return "敏感路径或临时文件";
	const browserTest = /^tests\/browser\/check_[a-z\d_]+\.py$/i.test(path);
	if (!contentFile.test(path) && !binary.test(path) && !browserTest) return "请在终端单独核对文件类型";
	if (
		!path.includes("/") &&
		!["astro.config.mjs", "package.json", "pnpm-lock.yaml", "tsconfig.json", "biome.json"].includes(path)
	)
		return "请确认根目录文件是否必要";
	return "";
}

// Read the committed versions together. Starting one git process per file
// made the change list particularly slow on Windows.
function originals(root, files) {
	const paths = files
		.filter(
			({ path, status }) => status !== "??" && status[0] !== "A" && !policy(path) && !binary.test(path),
		)
		.map(row => row.path);
	const output = new Map();
	if (!paths.length) return output;
	const entries = new Map(
		git(root, "ls-tree", "-rlz", "HEAD")
			.split("\0")
			.filter(Boolean)
			.map(entry => {
				const [info, path] = entry.split("\t");
				return [path, info.split(/\s+/)];
			}),
	);
	const needed = [];
	let total = 0;
	for (const path of paths) {
		const [mode, type, id, len] = entries.get(path) || [];
		if (
			!/^100(?:644|755)$/.test(mode) ||
			type !== "blob" ||
			Number(len) > 4 * 1024 * 1024 ||
			total + Number(len) > 32 * 1024 * 1024
		)
			continue;
		total += Number(len);
		needed.push({ path, id });
	}
	if (!needed.length) return output;
	const data = execFileSync("git", ["cat-file", "--batch"], {
		...execOptions(root),
		encoding: null,
		maxBuffer: 36 * 1024 * 1024,
		stdio: ["pipe", "pipe", "pipe"],
		input: needed.map(item => item.id).join("\n") + "\n",
	});
	let start = 0;
	for (const { path, id } of needed) {
		const end = data.indexOf(10, start);
		const [sha, type, len] = data.toString("ascii", start, end).split(" ");
		ensure(sha === id && type === "blob" && /^\d+$/.test(len), "无法读取提交版本");
		output.set(path, data.toString("utf8", end + 1, end + 1 + Number(len)));
		start = end + 2 + Number(len);
	}
	return output;
}

function contents(root, path, status, previous) {
	const disk = safe(root, ...path.split("/"));
	const removed = status.includes("D") && !existsSync(disk);
	const size = removed ? 0 : statSync(disk).size;
	const isBinary = binary.test(path);
	ensure(size <= (isBinary ? 20 : 4) * 1024 * 1024, "文件太大，请在终端核对");
	const existing = status !== "??" && status[0] !== "A" && !isBinary;
	if (existing && !previous) previous = originals(root, [{ path, status }]);
	ensure(!existing || previous.has(path), "旧版文件过大或类型不适合预览");
	const bytes = removed ? null : readFileSync(disk);
	const before = existing ? previous.get(path) : "";
	const after = bytes && !isBinary ? bytes.toString("utf8") : "";
	ensure(!before.includes("\0") && !after.includes("\0"), "请在终端核对二进制文件");
	ensure(
		!sensitive.test(before) &&
			!sensitive.test(after) &&
			!/^encrypted:\s*true\b/im.test(before + "\n" + after),
		"疑似敏感内容，已隐藏差异并禁止从后台提交",
	);
	const draft = /\.mdx?$/i.test(path) && /^draft:\s*true\b/im.test(after);
	return {
		before,
		after,
		size,
		isBinary,
		draft,
		stamp: revision(JSON.stringify([status, path, bytes && revision(bytes)])),
	};
}

export function workingTree(root) {
	const head = optional(root, "rev-parse", "--verify", "HEAD");
	const branch = optional(root, "branch", "--show-current");
	const remote = optional(root, "remote", "get-url", "--push", "--all", "origin");
	const target = optional(root, "rev-parse", "--verify", "refs/remotes/origin/main");
	const sameRemote = approvedRemote.test(remote);
	const state = { branch, head, target, sameRemote, files: [], ahead: 0, behind: 0, blocked: "" };
	if (!head || !branch) state.blocked = "请在已有提交的本地分支中使用发布功能";
	else if (
		["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-apply", "rebase-merge"].some(name =>
			existsSync(join(root, ".git", name)),
		)
	)
		state.blocked = "请先在终端完成当前的合并或变基";
	if (head && target) {
		const [behind, ahead] = git(root, "rev-list", "--left-right", "--count", target + "..." + head)
			.trim()
			.split(/\s+/)
			.map(Number);
		Object.assign(state, { behind, ahead });
	}
	const files = git(root, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all")
		.split("\0")
		.filter(Boolean);
	const changes = files.map(raw => ({ status: raw.slice(0, 2), path: raw.slice(3) }));
	const previous = head ? originals(root, changes) : new Map();
	for (const { status, path } of changes) {
		const row = { path, status, reason: policy(path) };
		if (status.includes("U") || ["AA", "DD"].includes(status)) state.blocked = "请先处理合并冲突";
		if (status !== "??" && status.trim().length > 1) row.reason = "暂存区与工作区不同，需在终端确认";
		if (!row.reason) {
			try {
				const { size, isBinary, draft, stamp } = contents(root, path, status, previous);
				Object.assign(row, { size, isBinary, draft, stamp });
				if (draft) row.reason = "仍为项目草稿，源码会公开";
			} catch (error) {
				row.reason = error instanceof EditorError ? error.message : "无法安全读取";
			}
		}
		state.files.push(row);
	}
	return state;
}

function outgoing(root, state) {
	ensure(
		!state.blocked &&
			state.sameRemote &&
			state.branch === "main" &&
			state.target &&
			state.ahead &&
			!state.behind,
		"请检查 main、origin 地址和本地跟踪分支，先在终端同步分叉的提交",
	);
	const range = state.target + ".." + state.head;
	const hashes = git(root, "rev-list", "--no-merges", range).trim().split("\n");
	ensure(hashes.length === state.ahead && hashes.length <= 20, "多分支或大量提交请在终端核对");
	const files = new Set();
	for (const hash of hashes) {
		const paths = git(
			root,
			"diff-tree",
			"--no-commit-id",
			"--no-renames",
			"--name-only",
			"-z",
			"-r",
			hash,
		)
			.split("\0")
			.filter(Boolean);
		for (const path of paths) {
			ensure(!policy(path), "待推送历史中包含受保护或未支持的文件，请在终端单独核对");
			files.add(path);
			if (!binary.test(path) && optional(root, "ls-tree", hash, "--", path)) {
				const raw = git(root, "cat-file", "blob", hash + ":" + path);
				ensure(
					!sensitive.test(raw) && !/^(?:encrypted|draft):\s*true\b/im.test(raw),
					"待推送历史包含疑似敏感信息或草稿，已阻止推送",
				);
			}
		}
	}
	return { files: [...files], hashes: hashes.map(id => id.slice(0, 10)), repository };
}

function commit(root, plan) {
	const all = plan.rows.map(i => i.path);
	const added = plan.rows.filter(i => i.status === "??").map(i => i.path);
	try {
		// --only leaves unrelated staged changes intact. New paths require an
		// intent-to-add entry, removed on failure without touching their bytes.
		if (added.length) git(root, "add", "--intent-to-add", "--", ...added);
		git(root, "commit", "--only", "-m", plan.message, "--", ...all);
		return { id: git(root, "rev-parse", "HEAD").trim().slice(0, 10) };
	} catch (error) {
		if (added.length) optional(root, "reset", "-q", "HEAD", "--", ...added);
		throw error;
	}
}
async function push(root, plan) {
	try {
		await run(
			"git",
			["push", "--no-force", "--no-follow-tags", "origin", plan.head + ":refs/heads/main"],
			{ ...execOptions(root), timeout: 90000 },
		);
		return { id: plan.head.slice(0, 10) };
	} catch {
		throw new EditorError("推送失败或超时，请核对网络、认证及远端分支，未尝试强制推送");
	}
}

export function createPublisher(root) {
	let pending,
		busy = false,
		preview;
	async function dispatch(input) {
		switch (input.action) {
			case "publishFiles":
				return workingTree(root);
			case "publishIssues": {
				const { items, sources } = inventory(root);
				const issues = [];
				for (const [key, label] of [
					["missing", "缺失"],
					["unused", "尚未找到静态引用"],
					["same", "内容重复"],
					["large", "体积较大"],
				]) {
					const paths = items.filter(row => row[key]).map(row => row.path);
					if (paths.length) issues.push({ label, paths });
				}
				const articles = articleReferences(sources);
				for (const [key, label] of [
					["missing", "双链未能唯一定位"],
					["orphan", "未与其他文章互链"],
					["unreferenced", "尚无其他文章引用"],
				]) {
					if (articles[key].length) issues.push({ label, paths: articles[key] });
				}
				return { issues };
			}
			case "publishDiff": {
				const row = workingTree(root).files.find(i => i.path === input.path && i.stamp === input.stamp);
				ensure(row && !row.reason, "文件已变动或受保护，请刷新后再试", 409);
				const { before, after, size, isBinary } = contents(root, row.path, row.status);
				ensure(before.length + after.length < 600000, "差异过大，请在终端核对");
				return { before, after, size, isBinary };
			}
			case "publishPlan": {
				const state = workingTree(root);
				ensure(!state.blocked && state.head === input.head, state.blocked || "分支已经变化，请刷新", 409);
				const { operation } = input;
				let details;
				if (operation === "commit") {
					const message = text(input.message, 160, true);
					ensure(
						!sensitive.test(message) && !/[\r\n]/.test(message),
						"提交说明可能包含敏感信息或无效字符",
					);
					ensure(
						Array.isArray(input.selection) && input.selection.length > 0 && input.selection.length <= 100,
						"请选择 1 至 100 个文件",
					);
					const rows = input.selection.map(item =>
						state.files.find(row => row.path === item.path && row.stamp === item.stamp),
					);
					ensure(
						rows.every(row => row && !row.reason) && new Set(rows).size === rows.length,
						"选中文件已变化或受保护，请刷新",
						409,
					);
					details = { message, rows };
				} else {
					ensure(operation === "push", "未知发布操作");
					details = outgoing(root, state);
				}
				const token = randomUUID();
				pending = {
					operation,
					...details,
					token,
					head: state.head,
					branch: state.branch,
					target: state.target,
					expires: Date.now() + 300000,
				};
				return { operation, ...details, token, branch: state.branch, issues: postIssues(root).issues };
			}
			case "publishLayout": {
				const { path } = input;
				ensure(pending && pending.expires > Date.now() && pending.token === input.token &&
					typeof path === "string" && /^src\/content\/posts\/.+\.md$/i.test(path) && !policy(path),
					"预览已失效，请重新核对", 409);
				if (pending.operation === "push") {
					// The worktree can differ from the commit about to be pushed.
					ensure(pending.files.includes(path), "此文章不在待推送列表中");
					if (!optional(root, "ls-tree", pending.head, "--", path)) return { source: null };
					return { source: publicPostBody(git(root, "cat-file", "blob", pending.head + ":" + path)) };
				}
				const row = pending.rows.find(row => row.path === path);
				ensure(row && !row.reason, "此文章不在待提交列表中");
				if (row.status.includes("D")) return { source: null };
				const post = getPost(root, path.slice("src/content/posts/".length));
				return { source: post.data.draft ? null : post.body };
			}
			case "publishApply": {
				ensure(
					input.confirm === true &&
						pending &&
						input.token === pending.token &&
						input.operation === pending.operation &&
						pending.expires > Date.now() &&
						!busy,
					"请重新预览并确认",
					409,
				);
				const plan = pending;
				pending = undefined;
				const state = workingTree(root);
				ensure(
					!state.blocked && state.head === plan.head && state.branch === plan.branch,
					"分支已变动，请重新预览",
					409,
				);
				busy = true;
				try {
					if (plan.operation === "commit") {
						ensure(
							plan.rows.every(row =>
								state.files.some(i => !i.reason && i.path === row.path && i.stamp === row.stamp),
							),
							"文件已变动，请重新预览",
							409,
						);
						return commit(root, plan);
					}
					ensure(state.target === plan.target, "远端跟踪分支已变动");
					outgoing(root, state);
					return await push(root, plan);
				} finally {
					busy = false;
				}
			}
			case "publishLinks":
				return (await import("./link-check.mjs")).checkLinks(root);
			case "publishStatus":
				return (await import("./link-check.mjs")).checkDeployment(root);
			case "publishBuild": {
				ensure(input.confirm === true && !busy, "请先确认构建，或等待上一项操作完成");
				busy = true;
				try {
					const { buildPreview } = await import("./build-preview.mjs");
					preview?.close();
					preview = await buildPreview(root);
					return { url: preview.url, seconds: preview.seconds };
				} finally {
					busy = false;
				}
			}
			default:
				throw new EditorError("未知发布操作");
		}
	}
	dispatch.close = () => preview?.close();
	return dispatch;
}
