import { execFile } from "node:child_process";
import { createReadStream, existsSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { EditorError, ensure, safe } from "./files.mjs";

const types = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript",
	".mjs": "text/javascript",
	".css": "text/css",
	".json": "application/json",
	".webmanifest": "application/manifest+json",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
	".ico": "image/x-icon",
	".avif": "image/avif",
	".woff2": "font/woff2",
	".woff": "font/woff",
	".ttf": "font/ttf",
	".xml": "application/xml",
	".wasm": "application/wasm",
	".txt": "text/plain; charset=utf-8",
	".csv": "text/csv",
};

// Keep built pages on their own origin. No directory listing or access to the
// control plane, no exposure to the LAN and no long-lived preview process.
export async function servePreview(root) {
	const dist = safe(root, "dist");
	ensure(existsSync(safe(dist, "index.html")), "构建目录没有首页");
	let timer;
	const server = createServer((req, res) => {
		try {
			const host = "127.0.0.1:" + req.socket.localPort;
			ensure(
				req.socket.remoteAddress === "127.0.0.1" &&
					req.headers.host === host &&
					["GET", "HEAD"].includes(req.method),
				"仅供本机预览",
			);
			const path = decodeURIComponent(req.url.split("?", 1)[0]);
			ensure(path.startsWith("/") && !path.startsWith("//"), "无效路径");
			const parts = path.slice(1).split("/").filter(Boolean);
			let entry = safe(dist, ...parts);
			if (statSync(entry).isDirectory()) {
				if (!path.endsWith("/")) {
					res.writeHead(308, { Location: encodeURI(path + "/") });
					return res.end();
				}
				entry = safe(dist, ...parts, "index.html");
			}
			const stat = statSync(entry);
			ensure(stat.isFile(), "文件不存在");
			res.writeHead(200, {
				"Cache-Control": "no-store",
				"Content-Length": stat.size,
				"X-Content-Type-Options": "nosniff",
				"Referrer-Policy": "no-referrer",
				"Content-Type": types[extname(entry).toLowerCase()] || "application/octet-stream",
			});
			if (req.method === "HEAD") return res.end();
			createReadStream(entry)
				.once("error", () => res.destroy())
				.pipe(res);
		} catch {
			res.writeHead(404);
			res.end();
		}
	});
	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolve);
	});
	const close = () => {
		clearTimeout(timer);
		server.close();
		server.closeAllConnections();
	};
	timer = setTimeout(close, 60 * 60_000);
	timer.unref();
	return { url: "http://127.0.0.1:" + server.address().port + "/", close };
}

export async function buildPreview(root) {
	ensure(
		root === realpathSync.native(dirname(fileURLToPath(new URL("../../package.json", import.meta.url)))),
		"只能构建本管理后台所属的项目",
	);
	const started = Date.now();
	const entry = process.env.npm_execpath;
	const script =
		entry && /[\\/]pnpm\.(?:c?js|mjs)$/.test(entry)
			? entry
			: join(process.env.APPDATA || "", "npm", "node_modules", "pnpm", "bin", "pnpm.cjs");
	const useNode = existsSync(script);
	ensure(useNode || process.platform !== "win32", "请通过 pnpm admin 启动后台");
	try {
		await promisify(execFile)(
			useNode ? process.execPath : "pnpm",
			useNode ? [script, "build"] : ["build"],
			{
				cwd: root,
				windowsHide: true,
				maxBuffer: 12 * 1024 * 1024,
				timeout: 12 * 60_000,
				env: { ...process.env, ENABLE_CONTENT_SYNC: "false", ASTRO_TELEMETRY_DISABLED: "1" },
			},
		);
	} catch (error) {
		const stage = [
			...String(error.stdout || "").matchAll(
				/(?:\[(build|pagefind|vite|fonts|content|astro)\]|(private-post|check-site|check-font-loading|check-global-style-loading)\.mjs)/gi,
			),
		].at(-1);
		throw new EditorError(
			"本地构建失败" +
				(stage ? "（" + (stage[1] || stage[2]) + "）" : "") +
				"，请在终端运行 pnpm build 查看详情",
		);
	}
	return { ...(await servePreview(root)), seconds: Math.round((Date.now() - started) / 1000) };
}
