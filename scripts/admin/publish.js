import { btn, dialog, diffHTML, escapeHTML, handle, icon, lineDiff, sizeOf, when } from "./studio.js";

const statusLabel = value =>
	({
		completed: "完成",
		success: "成功",
		failure: "失败",
		queued: "排队中",
		in_progress: "运行中",
		cancelled: "已取消",
		skipped: "已跳过",
		waiting: "等待中",
		timed_out: "超时",
		pending: "等待中",
	})[value] || escapeHTML(value);
const fileStatus = row => (row.status.includes("D") ? "删除" : /[?A]/.test(row.status) ? "新增" : "修改");
const summary = row =>
	`<b>${escapeHTML(row.path)}</b><small>${fileStatus(row)} · ${escapeHTML(row.reason || sizeOf(row.size))}</small>`;
const link = (url, label) =>
	`<a class="review-link" href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${label}${icon("open-in-new")}</a>`;
function netResults(rows) {
	const good = rows.filter(item => item.state === "ok").length;
	const failed = rows.filter(item => item.state === "bad").length;
	return `<p class="explain">${good} 项可访问 · ${failed} 项失效 · ${rows.length - good - failed} 项需人工复核</p>
		${rows
			.filter(item => item.state !== "ok")
			.map(
				item => `<div class="reference-line">
		<b>${escapeHTML(item.url || item.path)}</b><small>${escapeHTML(item.reason)} ${escapeHTML(item.titles?.join("、"))}</small></div>`,
			)
			.join("")}`;
}
export function showPublish({ main, api, signal, toast, refresh }) {
	const $ = selector => main.querySelector(selector);
	const report = $("#local-report");
	report.insertAdjacentHTML(
		"beforebegin",
		`<div class="studio-tabs review-tabs">
		<button type="button" data-tab="local" aria-pressed="true">${icon("fact-check-outline")}项目检查</button>
		<button type="button" data-tab="git" aria-pressed="false">${icon("folder-outline")}变更与提交</button>
		<button type="button" data-tab="deploy" aria-pressed="false">${icon("cloud-upload-outline")}线上部署</button></div>`,
	);
	report.insertAdjacentHTML(
		"beforeend",
		`<div class="review-block"><h2>资源检查</h2><div id="media-findings" class="explain">正在扫描…</div></div>
		<section class="review-block"><h2>外部链接</h2><p class="explain">手动检查公开文章和友链中的网页地址。仅请求响应头，跳过带参数和媒体链接。限流、重定向或超时会单独标记。</p>
		${btn("external-check", "检查外链", "link", "secondary")}<div id="external-result" role="status"></div></section>
		<section class="review-block"><h2>本地构建</h2><p class="explain">运行 pnpm build 并在本机预览一小时。会重新生成 dist 目录，不会推送。</p>
		${btn("local-build", "构建并预览", "visibility-outline", "secondary")}<div id="build-result" role="status"></div></section>`,
	);
	main.insertAdjacentHTML(
		"beforeend",
		`<section id="git-report" hidden></section>
		<section id="deploy-report" class="review-block" hidden>
		<h2>GitHub Pages</h2><p class="explain">查询 main 最近一次部署的构建和发布步骤，成功后再检查首页、归档和已发布的固定链接。</p>
		${btn("actions-refresh", "查询部署", "sync", "secondary")}<div id="actions-result" role="status"></div></section>`,
	);

	async function perform(button, out, loading, task) {
		button.disabled = true;
		out.textContent = loading;
		out.classList.add("explain");
		try {
			const html = await task();
			if (!signal.aborted) out.innerHTML = html;
		} catch (error) {
			if (!signal.aborted) out.textContent = error.message;
		} finally {
			button.disabled = false;
		}
	}
	void api("publishIssues")
		.then(({ issues }) => {
			if (signal.aborted) return;
			$("#media-findings").innerHTML =
				issues
					.map(
						group => `<details><summary>${escapeHTML(group.label)} · ${group.paths.length}</summary>
			${group.paths.map(path => `<p>${escapeHTML(path)}</p>`).join("")}</details>`,
					)
					.join("") || "没有需要复核的资源";
		})
		.catch(error => {
			if (!signal.aborted) $("#media-findings").textContent = error.message;
		});
	$("#external-check").onclick = event =>
		perform(event.currentTarget, $("#external-result"), "正在检查公开链接…", async () => {
			const { results, skipped } = await api("publishLinks");
			return netResults(results) + `<p>已跳过 ${skipped} 个不适合自动检查的链接。</p>`;
		});
	$("#local-build").onclick = event => {
		if (!confirm("确认重建本地 dist 目录并启动临时预览？")) return;
		void perform(event.currentTarget, $("#build-result"), "构建中，请稍候…", async () => {
			const result = await api("publishBuild", { confirm: true });
			return `构建完成 · ${result.seconds} 秒　${link(result.url, "打开预览")}`;
		});
	};
	$("#actions-refresh").onclick = event =>
		perform(event.currentTarget, $("#actions-result"), "正在查询 GitHub Actions…", async () => {
			const info = await api("publishStatus");
			return `<div class="reference-line"><b>${statusLabel(info.status)} · ${escapeHTML(info.sha)} · ${when(info.updatedAt)}</b>
			${link(info.url, "在 GitHub 查看运行详情")}</div>${info.jobs
				.map(
					job => `<div class="reference-line"><b>${escapeHTML(job.name)} · ${statusLabel(job.state)}</b>
			${job.steps.map(step => `<small>${escapeHTML(step.name)} · ${statusLabel(step.state)}</small>`).join("")}</div>`,
				)
				.join("")}
			${info.pages.length ? "<h3>线上页面</h3>" + netResults(info.pages) : ""}`;
		});
	const git = $("#git-report");
	let state,
		generation = 0;
	async function diff(row) {
		const box = dialog(row.path, '<div id="file-diff">正在读取差异…</div>', "", true);
		const area = box.querySelector("#file-diff");
		try {
			const result = await api("publishDiff", { path: row.path, stamp: row.stamp });
			area.innerHTML = result.isBinary
				? `二进制文件 · ${sizeOf(result.size)}`
				: diffHTML(lineDiff(result.before, result.after));
		} catch (error) {
			area.textContent = error.message;
		}
	}
	async function plan(operation) {
		const push = operation === "push";
		const selection = [...git.querySelectorAll("[data-include]:checked")].map(el => {
			const { path, stamp } = state.files[el.dataset.include];
			return { path, stamp };
		});
		const details = await api("publishPlan", {
			operation,
			selection,
			head: state.head,
			message: $("#commit-message").value,
		});
		if (signal.aborted) return;
		const overview = push
			? `<p>${escapeHTML(details.repository)} · main</p><p class="explain">即将公开 ${details.hashes.length} 条本地提交，触发 GitHub Pages 部署。未提交的文件不会推送。</p>
			<p>${details.hashes.map(escapeHTML).join("、")}</p>${details.files.map(path => `<div class="reference-line">${escapeHTML(path)}</div>`).join("")}`
			: `<h3>${escapeHTML(details.message)}</h3><p class="explain">提交到本地 ${escapeHTML(details.branch)}，仅包含以下 ${details.rows.length} 个文件。</p>
			${details.rows.map(row => `<div class="reference-line">${summary(row)}</div>`).join("")}`;
		const box = dialog(
			push ? "推送到 GitHub" : "确认本地提交",
			overview +
				(details.issues.length
					? `<p class="warn explain">项目检查仍有 ${details.issues.length} 项提示，请确认已核对。</p>`
					: "") +
				`<label class="review-check"><input type="checkbox" id="confirm-files">${push ? "我确认公开上述提交并部署" : "我已检查所选文件与删除项"}</label>`,
			'<button type="button" data-cancel>返回</button>' +
				btn("confirm-publish", push ? "确认推送" : "确认提交", push ? "publish" : "check", "primary"),
		);
		const button = box.querySelector("#confirm-publish");
		button.disabled = true;
		const paths = (push ? details.files : details.rows.map(row => row.path)).filter(path => /^src\/content\/posts\/.+\.md$/i.test(path));
		if (paths.length) {
			const check = box.querySelector("#confirm-files");
			check.disabled = true;
			const status = document.createElement("p");
			status.setAttribute("role", "status");
			status.className = "explain";
			check.closest("label").before(status);
			const controller = new AbortController();
			box.addEventListener("close", () => controller.abort(), { once: true });
			try {
				const { reviewPublication } = await import("./typography.js");
				status.innerHTML = await reviewPublication({ api, details, paths, signal: controller.signal, status });
				if (status.textContent.includes("复核") || status.textContent.includes("无法")) status.classList.add("warn");
			} catch { status.textContent = "未能完成排版检查，请手动预览。"; }
			if (!box.open || signal.aborted) return;
			check.disabled = false;
		}
		box.querySelector("#confirm-files").onchange = event => (button.disabled = !event.target.checked);
		handle(box, "#confirm-publish", async () => {
			if (!box.querySelector("#confirm-files").checked) return;
			const result = await api("publishApply", { operation, token: details.token, confirm: true });
			box.close();
			toast((push ? "已推送 " : "已在本地提交 ") + result.id);
			if (!signal.aborted) await refresh(push ? "deploy" : "git");
		});
	}
	async function files() {
		const seq = ++generation;
		git.innerHTML = '<p class="explain">正在读取 Git 工作区…</p>';
		try {
			const tree = await api("publishFiles");
			if (signal.aborted || seq !== generation) return;
			state = tree;
			git.innerHTML = `<div class="review-branch">
				<div><h2>${escapeHTML(tree.branch || "未选择分支")} · ${escapeHTML(tree.head.slice(0, 9))}</h2>
				<p class="explain">${tree.target ? `相比本机记录的 origin/main，领先 ${tree.ahead}，落后 ${tree.behind}` : "无远端跟踪分支"}</p></div>
				${btn("push-plan", "预览推送", "cloud-upload-outline", "secondary")}</div>
				${tree.blocked ? `<p class="explain warn">${escapeHTML(tree.blocked)}</p>` : ""}
				<p class="explain">点击文件查看差异。默认不勾选文件，已有暂存内容会单独保留。</p>
				<div id="change-list">${
					tree.files
						.map(
							(row, i) => `<div class="asset-row git-row">
					<input type="checkbox" aria-label="选择 ${escapeHTML(row.path)}" data-include="${i}" ${row.reason || tree.blocked ? "disabled" : ""}>
					<button type="button" data-diff="${i}" ${row.reason ? "disabled" : ""}><span class="media-name">${summary(row)}</span>${icon(row.reason ? "lock-person-outline" : "chevron-right")}</button></div>`,
						)
						.join("") || '<p class="explain">工作区干净</p>'
				}</div>
				<div class="commit-controls">
					<input type="text" maxlength="160" id="commit-message" placeholder="本次修改说明" aria-label="提交说明">
					${btn("commit-plan", "预览提交", "check", "primary")}
				</div>`;
			const selected = () => {
				const n = git.querySelectorAll("[data-include]:checked").length;
				$("#commit-plan").disabled = !n || !$("#commit-message").value.trim();
				$("#commit-plan").textContent = n ? "预览提交 · " + n : "预览提交";
			};
			selected();
			git.oninput = selected;
			for (const btn of git.querySelectorAll("[data-diff]"))
				btn.onclick = () => diff(tree.files[btn.dataset.diff]);
			$("#push-plan").disabled = Boolean(
				tree.blocked || !tree.sameRemote || tree.branch !== "main" || !tree.ahead || tree.behind,
			);
			for (const op of ["commit", "push"])
				$("#" + op + "-plan").onclick = async event => {
					const el = event.currentTarget;
					el.disabled = true;
					try {
						await plan(op);
					} catch (e) {
						toast(e.message, true);
					} finally {
						el.disabled = false;
					}
				};
		} catch (e) {
			git.textContent = e.message;
		}
	}
	function switchTab(tab) {
		for (const choice of main.querySelectorAll("[data-tab]")) {
			const active = tab === choice.dataset.tab;
			choice.setAttribute("aria-pressed", String(active));
			$("#" + choice.dataset.tab + "-report").hidden = !active;
		}
		if (tab === "git" && !state) void files();
	}
	for (const choice of main.querySelectorAll("[data-tab]"))
		choice.onclick = () => switchTab(choice.dataset.tab);
	return switchTab;
}
