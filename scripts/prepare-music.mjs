import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { isMusicCatalog } from "../src/utils/music-catalog.ts";

const run = promisify(execFile);

// Ask for anonymous, full-length streaming rights. In particular, fee 8
// allows normal-quality playback but can charge for HD or downloads.
const freeTiers = new Set([0, 8]);

export function canPlayInFull(song, privilege) {
	return Boolean(
		song &&
			privilege &&
			Number.isSafeInteger(song.id) &&
			song.id > 0 &&
			song.id === privilege.id &&
			freeTiers.has(song.fee) &&
			freeTiers.has(privilege.fee) &&
			song.st === 0 &&
			privilege.st === 0 &&
			Number.isFinite(privilege.pl) &&
			privilege.pl > 0 &&
			Number.isFinite(privilege.fl) &&
			privilege.fl > 0 &&
			!song.noCopyrightRcmd &&
			!song.freeTrialInfo &&
			!privilege.freeTrialInfo &&
			!privilege.freeTrialPrivilege?.resConsumable &&
			!privilege.freeTrialPrivilege?.userConsumable &&
			!privilege.cs &&
			!privilege.preSell &&
			!privilege.code,
	);
}

async function requestJson(url) {
	let data;
	// Node 22.17 fetch does not honor HTTPS_PROXY. Use the system HTTP
	// client in proxied environments, without shell expansion or .curlrc.
	if (process.env.HTTPS_PROXY || process.env.https_proxy) {
		const { stdout } = await run(
			process.platform === "win32" ? "curl.exe" : "curl",
			["-q", "-fsS", "--max-time", "12", url.href],
			{ encoding: "utf8", windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
		).catch((error) => {
			throw new Error("请求网易云失败 (curl " + error.code + ")");
		});
		data = JSON.parse(stdout);
	} else {
		const response = await fetch(url, {
			credentials: "omit",
			signal: AbortSignal.timeout(12000),
		});
		if (!response.ok) throw new Error("HTTP " + response.status);
		data = await response.json();
	}
	if (data.code !== 200) throw new Error("网易云返回 " + data.code);
	return data;
}

function coverUrl(value) {
	if (!value) return "";
	const url = new URL(value);
	if (
		!["http:", "https:"].includes(url.protocol) ||
		!url.hostname.endsWith(".music.126.net")
	)
		return "";
	return "https://" + url.hostname + url.pathname + "?param=160y160";
}

export async function collectFreeTracks(playlistId, request = requestJson) {
	if (!/^\d+$/.test(playlistId)) throw new Error("无效的网易云歌单 ID");
	const detail = new URL("https://music.163.com/api/v6/playlist/detail");
	detail.search = new URLSearchParams({
		id: playlistId,
		n: "1000",
		s: "0",
	}).toString();
	const { playlist } = await request(detail);
	// The public preview contains only the first few tracks. Read all IDs,
	// then associate each record with its own privilege, never by array index.
	if (
		String(playlist?.id) !== playlistId ||
		!Array.isArray(playlist.trackIds) ||
		playlist.trackIds.length !== playlist.trackCount
	) {
		throw new Error("歌单曲目清单不完整");
	}
	const ids = [...new Set(playlist.trackIds.map((item) => item.id))];
	if (!ids.every((id) => Number.isSafeInteger(id) && id > 0))
		throw new Error("无效的曲目 ID");
	const tracks = [];
	const counts = { total: ids.length, vip: 0, paid: 0, unavailable: 0 };
	for (let offset = 0; offset < ids.length; offset += 100) {
		const batch = ids.slice(offset, offset + 100);
		const url = new URL("https://music.163.com/api/v3/song/detail");
		url.searchParams.set("c", JSON.stringify(batch.map((id) => ({ id }))));
		const { songs, privileges } = await request(url);
		if (
			!Array.isArray(songs) ||
			!songs.length ||
			!Array.isArray(privileges) ||
			!privileges.length
		)
			throw new Error("曲目权限缺失");
		const metadata = new Map(songs.map((item) => [item.id, item]));
		const rights = new Map(privileges.map((item) => [item.id, item]));
		for (const id of batch) {
			const song = metadata.get(id);
			const privilege = rights.get(id);
			if (
				!canPlayInFull(song, privilege) ||
				typeof song.name !== "string" ||
				!song.name.trim()
			) {
				if (song?.fee === 1 || privilege?.fee === 1) counts.vip++;
				else if (song?.fee === 4 || privilege?.fee === 4) counts.paid++;
				else counts.unavailable++;
				continue;
			}
			tracks.push({
				id,
				title: song.name,
				artist:
					song.ar
						?.map((artist) => artist.name)
						.filter(Boolean)
						.join(" / ") || "",
				pic: coverUrl(song.al?.picUrl),
				duration: Math.round(song.dt / 1000) || 0,
			});
		}
	}
	const catalog = { version: 1, playlistId, tracks };
	if (!isMusicCatalog(catalog, playlistId)) throw new Error("无效的曲目信息");
	return { catalog, counts };
}

function usesFreePlaylist(config) {
	return (
		config.enable &&
		config.freeOnly &&
		config.mode === "meting" &&
		config.server === "netease" &&
		config.type === "playlist"
	);
}

async function readCatalog(file, playlistId) {
	const catalog = await readFile(file, "utf8")
		.then(JSON.parse)
		.catch(() => null);
	return isMusicCatalog(catalog, playlistId) ? catalog : null;
}

// Streaming rights depend on the region. Builds only verify the copy that
// Astro made from public/. Refresh it explicitly from the listener's region.
export async function verifyMusicSnapshot(config, dir, logger = console) {
	if (!usesFreePlaylist(config)) return;
	const catalog = await readCatalog(
		new URL("music/playlist.json", dir),
		config.id,
	);
	if (!catalog) {
		throw new Error(
			"已筛选歌单缺失、格式无效或 ID 不匹配。请在本地运行 pnpm run update-music 并提交 public/music/playlist.json。",
		);
	}
	logger.info(`已验证本地筛选的歌单，共 ${catalog.tracks.length} 首`);
}

// Never publish unfiltered metadata or replace an existing catalog mid-request.
export async function prepareMusic(
	config,
	dir,
	logger = console,
	request = requestJson,
) {
	if (!usesFreePlaylist(config)) return;
	const file = new URL("music/playlist.json", dir);
	let result;
	try {
		result = await collectFreeTracks(config.id, request);
	} catch (error) {
		const cached = await readCatalog(file, config.id);
		if (!cached) throw error;
		logger.warn(
			`网易云权限刷新失败，沿用同一歌单上次筛选的 ${cached.tracks.length} 首（${error.message}）`,
		);
		return;
	}
	const { catalog, counts } = result;
	await mkdir(new URL("./", file), { recursive: true });
	await writeFile(file, JSON.stringify(catalog) + "\n");
	logger.info(
		`歌单共 ${counts.total} 首，保留 ${catalog.tracks.length} 首，跳过 VIP ${counts.vip} 首、另购 ${counts.paid} 首、不可用 ${counts.unavailable} 首`,
	);
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	const { musicPlayerConfig } = await import("../src/config/musicConfig.ts");
	await prepareMusic(
		musicPlayerConfig,
		new URL("../public/", import.meta.url),
		{
			info: console.info,
			warn(message) {
				console.warn(message);
				process.exitCode = 1;
			},
		},
	);
}
