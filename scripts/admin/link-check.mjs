import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { BlockList, isIP } from "node:net";
import { promisify } from "node:util";
import { marked } from "marked";
import { EditorError, ensure } from "./files.mjs";
import { getPost, listPosts } from "./posts.mjs";
import { listTable } from "./collections.mjs";

const reserved = new BlockList();
for (const network of [
	"0.0.0.0/8",
	"10.0.0.0/8",
	"100.64.0.0/10",
	"127.0.0.0/8",
	"169.254.0.0/16",
	"172.16.0.0/12",
	"192.0.0.0/24",
	"192.0.2.0/24",
	"192.88.99.0/24",
	"192.168.0.0/16",
	"198.18.0.0/15",
	"198.51.100.0/24",
	"203.0.113.0/24",
	"224.0.0.0/3",
]) {
	const [networkAddress, size] = network.split("/");
	reserved.addSubnet(networkAddress, Number(size));
}
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [prefix, length] of [
	["2001::", 23],
	["2001:db8::", 32],
	["2002::", 16],
	["3fff::", 20],
])
	reserved.addSubnet(prefix, length, "ipv6");

export function publicAddress(ip) {
	if (isIP(ip) === 4) return !reserved.check(ip);
	return isIP(ip) === 6 && globalV6.check(ip, "ipv6") && !reserved.check(ip, "ipv6");
}
export function checkable(raw) {
	try {
		const url = new URL(raw);
		// Only public web pages. Skip credentials, query strings, media and
		// signed endpoints. Never follow redirects to local or untrusted origins.
		if (
			!/^https?:$/.test(url.protocol) ||
			url.port ||
			url.username ||
			url.password ||
			url.search ||
			raw.length > 1024 ||
			!url.hostname.includes(".") ||
			isIP(url.hostname) ||
			/(?:^|\.)(?:localhost|test|local|internal|lan|home|onion|invalid|arpa|example)\.?$/i.test(
				url.hostname,
			) ||
			/(?:music\.|music163|meting|spotify|soundcloud|kuwo|kugou|netease|y\.qq\.com|sevensnight\.github\.io)/i.test(
				url.hostname,
			) ||
			/(?:token|secret|auth|webhook|callback|password|signature|logout|unsubscribe|\/api\/|%[a-f\d]{2}.*%3[dDfF]|\.(?:mp\d|m4a|wav|ogg|opus|flac|m3u8?|aac|mid|zip|tar|gz|exe|rar|7z|jpg|png|webp|gif|svg|js|css|pdf)$)/i.test(
				url.pathname,
			)
		)
			return;
		url.hash = "";
		return url.href;
	} catch {
		return;
	}
}
export async function probe(
	href,
	resolve = lookup,
	transport = href.startsWith("https:") ? https : http,
) {
	const url = new URL(href);
	let timer, req;
	try {
		const timeout = new Promise(resolve => {
			timer = setTimeout(() => resolve(null), 6500);
		});
		const list = await Promise.race([resolve(url.hostname, { all: true }), timeout]);
		if (!list) return { state: "unknown", reason: "解析超时" };
		if (!list.length || !list.every(entry => publicAddress(entry.address)))
			return { state: "skip", reason: "非公网地址" };
		const chosen = list.find(entry => entry.family === 4) ?? list[0];
		const status = await Promise.race([
			timeout,
			new Promise((resolve, reject) => {
				// Pin the resolved address, retain the original host and certificate
				// checks, send only HEAD and never forward credentials or redirects.
				req = transport(
					url,
					{
						method: "HEAD",
						agent: false,
						autoSelectFamily: false,
						family: chosen.family,
						lookup: (_, options, callback) =>
							options.all ? callback(null, [chosen]) : callback(null, chosen.address, chosen.family),
						headers: { "User-Agent": "SevensNight-LinkCheck/1.0" },
					},
					response => {
						resolve(response.statusCode);
						response.destroy();
					},
				);
				req.once("error", reject);
				req.end();
			}),
		]);
		const state =
			status === 404 || status === 410 ? "bad" : status >= 200 && status < 300 ? "ok" : "unknown";
		return { state, reason: status ? "HTTP " + status : "连接超时" };
	} catch {
		return { state: "unknown", reason: "网络或证书错误" };
	} finally {
		clearTimeout(timer);
		req?.destroy();
	}
}
async function mapFew(items, task) {
	let index = 0;
	const output = [];
	await Promise.all(
		Array.from({ length: Math.min(4, items.length) }, async () => {
			while (index < items.length) {
				const id = index++;
				output[id] = await task(items[id]);
			}
		}),
	);
	return output;
}
export async function checkLinks(root, request = probe) {
	const targets = new Map();
	let skipped = 0;
	function add(raw, title) {
		if (!/^https?:\/\//i.test(raw)) return;
		const url = checkable(raw);
		if (!url) {
			skipped++;
			return;
		}
		if (!targets.has(url)) targets.set(url, new Set());
		targets.get(url).add(title);
	}
	for (const row of listPosts(root))
		if (!row.draft) {
			const post = getPost(root, row.id);
			marked.walkTokens(marked.lexer(post.body), token => {
				if (token.type === "link") add(token.href, row.title);
			});
		}
	try {
		for (const friend of listTable(root, "friends").items) add(friend.siteurl, friend.title);
	} catch {
		/* A minimal project can have no friends table. */
	}
	const results = await mapFew([...targets], async ([url, titles]) => ({
		url,
		titles: [...titles],
		...(await request(url)),
	}));
	return { results, skipped };
}

const repo = "sevensnight/sevensnight.github.io";
const origin = "https://sevensnight.github.io";
const run = promisify(execFile);
async function gh(root, args) {
	try {
		const { stdout } = await run("gh", ["run", ...args, "-R", repo], {
			cwd: root,
			timeout: 20000,
			maxBuffer: 2_000_000,
			windowsHide: true,
			env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_HOST: "github.com" },
		});
		return JSON.parse(stdout);
	} catch {
		throw new EditorError("暂时无法读取 GitHub Actions，请检查网络和 gh 登录状态");
	}
}
export async function checkDeployment(root, list = gh, request = probe) {
	const latest = await list(root, [
		"list",
		"--branch",
		"main",
		"--workflow",
		"deploy.yml",
		"--limit",
		"1",
		"--json",
		"databaseId",
	]);
	const id = latest[0]?.databaseId;
	ensure(Number.isSafeInteger(id) && id > 0, "暂时没有找到 main 的部署记录");
	const data = await list(root, [
		"view",
		String(id),
		"--json",
		"headSha,status,conclusion,updatedAt,jobs",
	]);
	const clean = name =>
		/(?:secret|token|password|:\/\/|github_pat_|gh[pousr]_)/i.test(name)
			? "受保护的步骤"
			: name.slice(0, 140);
	const jobs = data.jobs.map(job => ({
		name: clean(job.name),
		state: job.conclusion || job.status,
		steps: (job.steps ?? [])
			.filter(step => step.conclusion === "failure" || step.status === "in_progress")
			.map(step => ({ name: clean(step.name), state: step.conclusion || step.status })),
	}));
	const pages = new Set(["/", "/archive/"]);
	for (const row of listPosts(root)) {
		if (!row.draft && /^[\p{L}\p{N}_-]+$/u.test(row.permalink))
			pages.add("/" + encodeURIComponent(row.permalink) + "/");
	}
	return {
		url: "https://github.com/" + repo + "/actions/runs/" + id,
		sha: data.headSha.slice(0, 10),
		updatedAt: data.updatedAt,
		status: data.conclusion || data.status,
		jobs,
		pages:
			data.conclusion === "success"
				? await mapFew([...pages], async path => ({
						path: decodeURIComponent(path),
						...(await request(origin + path)),
					}))
				: [],
	};
}
