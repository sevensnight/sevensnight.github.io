import { icon, iconButton, btn, escapeHTML as escape } from "./studio.js";
import { codeNoteEdit } from "./code-note-edit.js";
const $ = query => document.querySelector(query);
const main = $("main");
const nav = $("nav");
const token = $('meta[name="editor-token"]').content;
const views = {
	posts: ["文章", "article-outline", "新建文章"],
	drafts: ["私稿箱", "lock-person-outline"],
	backups: ["数据管理", "settings-backup-restore"],
	resources: ["资源管理", "inventory-2-outline"],
	diary: ["日记", "book-outline", "写日记"],
	albums: ["相册", "photo-library-outline", "新建相册"],
	anime: ["追番", "movie-outline", "添加番剧"],
	music: ["歌单", "headphones-outline"],
	friends: ["友链", "groups-outline", "添加友链"],
	check: ["发布前检查", "fact-check-outline"],
};
const groups = {
	内容管理: ["posts", "drafts", "diary", "albums"],
	个人空间: ["anime", "music", "friends"],
	站点维护: ["resources", "backups", "check"],
};
const units = { posts: "篇", diary: "篇", anime: "部", albums: "本", friends: "条", music: "首" };
const statuses = { watching: "在看", completed: "看完", planned: "想看" };
const layouts = { posts: "list", anime: "grid", albums: "grid" };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const split = value => value.split(/[,，\n]/).map(item => item.trim()).filter(Boolean);
const uploads = new Map();
const previewImages = new Map();
const notice = $("#toast");
const narrow = matchMedia("(max-width: 820px)");
const compact = matchMedia("(max-width: 1100px)");
const side = $("#sidebar");
const app = $(".workspace");
const menu = $("#menu");
let toastTimer;
let current = "posts";
let loaded;
let dirty = false;
let save;
let busy = false;
let nextView;
let currentForm;
let draftSession;
let migratedDrafts = false;
let privateMode = false;
let filter = "all";
let category = "";
let query = "";
let order = "new";
let page = 0;
let layout = "list";
let listPosition;

function preference(name, fallback) {
	try { return localStorage.getItem("sn-editor:" + name) ?? fallback; } catch { return fallback; }
}
function remember(name, value) {
	try { localStorage.setItem("sn-editor:" + name, value); } catch { /* Memory-only preferences are fine. */ }
}

function setTheme(theme) {
	document.documentElement.dataset.theme = theme;
	for (const el of document.querySelectorAll("[data-appearance]")) {
		el.setAttribute("aria-pressed", String(el.dataset.appearance === theme));
	}
}

function setNavigation(open = false) {
	const mobile = narrow.matches;
	const reduced = !mobile && preference("sidebar", compact.matches ? "compact" : "full") === "compact";
	const shown = mobile && open;
	document.body.classList.toggle("compact", reduced);
	document.body.classList.toggle("menu-open", shown);
	$("#shade").hidden = !shown;
	app.inert = shown;
	side.inert = mobile && !shown;
	menu.innerHTML = icon(mobile ? "menu" : reduced ? "left-panel-open" : "left-panel-close");
	const label = mobile ? "打开导航" : reduced ? "展开侧栏" : "收起侧栏";
	menu.setAttribute("aria-label", label);
	menu.setAttribute("aria-expanded", String(mobile ? shown : !reduced));
	menu.title = label;
	if (shown) $("#dismiss").focus();
}

function closeNavigation() {
	setNavigation();
	menu.focus({ preventScroll: true });
}

function setupNavigation() {
	const appearance = $(".appearance");
	appearance.innerHTML = [["light", "浅色", "light-mode-outline"], ["auto", "跟随系统", "computer-outline"], ["dark", "深色", "dark-mode-outline"]]
		.map(([key, label, symbol]) => iconButton(label, symbol, `data-appearance="${key}"`)).join("");
	setTheme(preference("theme", "auto"));
	appearance.onclick = event => {
		const target = event.target.closest("[data-appearance]");
		if (!target) return;
		setTheme(target.dataset.appearance);
		remember("theme", target.dataset.appearance);
	};
	nav.innerHTML = Object.entries(groups).map(([group, names]) => `<section aria-label="${group}"><h2>${group}</h2>${
		names.map(key => {
			const [name, symbol] = views[key];
			return `<button type="button" data-view="${key}" title="${name}" aria-label="${name}">${icon(symbol)}<span>${name}</span></button>`;
		}).join("")
	}</section>`).join("");
	nav.onclick = event => {
		const item = event.target.closest("[data-view]");
		if (!item) return;
		if (narrow.matches) closeNavigation();
		if (busy) nextView = item.dataset.view;
		else void run(() => navigate(item.dataset.view));
	};
	menu.onclick = () => {
		if (!narrow.matches) remember("sidebar", document.body.classList.contains("compact") ? "full" : "compact");
		setNavigation(true);
	};
	$("#dismiss").onclick = $("#shade").onclick = closeNavigation;
	narrow.addEventListener("change", () => setNavigation());
	compact.addEventListener("change", () => setNavigation());
	setNavigation();
}

function breadcrumb(label) {
	const group = Object.keys(groups).find(key => groups[key].includes(current));
	const trail = [group, views[current][0], label].filter(Boolean);
	$("#path").innerHTML = trail.map(name => `<span>${escape(name)}</span>`).join(icon("chevron-right"));
	document.title = trail.at(-1) + " · SevensNight";
}

function toast(message, error = false) {
	clearTimeout(toastTimer);
	notice.textContent = message;
	notice.classList.toggle("error", error);
	notice.hidden = false;
	toastTimer = setTimeout(() => notice.hidden = true, error ? 6000 : 2600);
}

async function api(action, fields = {}, signal) {
	const result = await fetch("/api", {
		signal,
		method: "POST", headers: { "Content-Type": "application/json", "X-Editor-Token": token },
		body: JSON.stringify({ ...fields, action }),
	});
	const data = await result.json();
	if (!result.ok) throw new Error(data.error || "操作失败");
	return data;
}

async function run(task) {
	if (busy) return;
	busy = true;
	main.setAttribute("aria-busy", "true");
	try {
		await task();
	} catch (error) {
		toast(error.message === "Failed to fetch" ? "连接失败，请确认本地管理服务仍在运行" : error.message, true);
	} finally {
		busy = false;
		main.removeAttribute("aria-busy");
		// A quick second click should land on the last requested list, even
		// while the previous list is being read. Never replay a save action.
		if (nextView) {
			const view = nextView;
			nextView = undefined;
			void run(() => navigate(view));
		}
	}
}

let screenScope = new AbortController();
function reset() {
	screenScope.abort();
	screenScope = new AbortController();
	stopImages();
	document.body.classList.remove("writing");
	dirty = false;
	save = undefined;
	for (const file of uploads.values()) URL.revokeObjectURL(file.url);
	uploads.clear();
	previewImages.clear();
	currentForm = undefined;
	draftSession = undefined;
	privateMode = false;
	window.scrollTo(0, 0);
}

const field = (name, label, value = "", type = "text", attributes = "", wide = "") => {
	const safe = escape(Array.isArray(value) ? value.join(", ") : value);
	const props = `name="${name}" ${attributes}`;
	if (type === "date" || type === "combo") {
		const date = type === "date";
		const behavior = date ? 'data-date inputmode="numeric" placeholder="选择日期"' :
			'role="combobox" aria-autocomplete="list" aria-expanded="false"';
		return `<div class="pick-field ${wide}">
			<label for="field-${name}">${label}</label>
			<div class="pick-input">
				<input type="text" id="field-${name}" ${props} ${behavior} value="${safe}" autocomplete="off">
				<button type="button" aria-label="选择${label}" aria-expanded="false" aria-haspopup="${date ? "dialog" : "listbox"}"${date ? "" : ' tabindex="-1"'}>
					${icon(date ? "calendar-month-outline" : "keyboard-arrow-down")}
				</button>
			</div>
		</div>`;
	}
	let input;
	if (type === "textarea") input = `<textarea ${props} rows="4">${safe}</textarea>`;
	else if (type === "check") input = `<input type="checkbox" ${props} ${value ? "checked" : ""}>`;
	else if (type === "status") input = `<span class="select-shell"><select ${props}>${Object.entries(statuses).map(([id, title]) =>
		`<option value="${id}" ${id === value ? "selected" : ""}>${title}</option>`).join("")}</select>${icon("keyboard-arrow-down")}</span>`;
	else input = `<input type="${type}" ${props} value="${safe}">`;
	return `<label class="${wide}">${type === "check" ? input + label : label + input}</label>`;
};

function values() {
	const output = Object.create(null);
	for (const el of currentForm.elements) {
		if (!el.name || el.disabled) continue;
		output[el.name] = el.type === "checkbox" ? el.checked :
			el.hasAttribute("data-date") ? el.dataset.iso :
			el.type === "number" ? (el.value === "" ? null : el.valueAsNumber) :
			["tags", "genre", "images"].includes(el.name) ? split(el.value) : el.value;
	}
	return output;
}

function changed() {
	dirty = true;
	draftSession?.schedule();
	const status = $("#changes");
	if (status) { status.textContent = "未保存"; status.title = ""; }
}

function header(title, count, actions = "") {
	return `<header class="page-heading">
		<h1>${escape(title)}${count == null ? "" : `<span class="total">${count}</span>`}</h1>
		<div class="actions">${actions}</div></header>`;
}

function editor(title, contents, persist) {
	reset();
	breadcrumb(title);
	const writing = current === "posts";
	document.body.classList.toggle("writing", writing);
	const actions = `<span id="changes" role="status"></span>
		${writing ? `<div class="view-mode" role="group" aria-label="编辑器视图">
			${iconButton("编辑", "edit-note", 'id="edit-mode" aria-pressed="true"')}
			${iconButton("并排预览", "vertical-split-outline", 'id="split" aria-pressed="false"')}
			<button type="button" id="preview" title="预览" aria-pressed="false" aria-label="预览">${icon("visibility-outline")}<span>预览</span></button>
		</div>
		${iconButton("文章设置", "tune", 'id="settings" aria-controls="post-options"')}` : ""}
		<button class="primary" type="submit" title="保存到本地 (Ctrl + S)">${icon("save-outline")}<span>保存到本地</span><span class="short">保存</span></button>`;
	main.innerHTML = `<form class="${writing ? "post-editor" : "item-editor"}" novalidate>
		<header class="editor-head">
			${iconButton("返回列表", "arrow-back", 'id="back"')}
			<h1>${escape(title)}</h1>
			<div class="actions">${actions}</div>
		</header>
		${contents}</form>`;
	currentForm = main.querySelector("form");
	currentForm.addEventListener("input", changed);
	$("#back").onclick = () => run(() => navigate(privateMode ? "drafts" : current));
	save = (toProject = false) => {
		if (privateMode && !toProject) {
			void run(async () => {
				const backedUp = await draftSession.flush(true);
				dirty = false;
				if (backedUp) toast("已存入本机私稿箱");
			});
			return;
		}
		// Only reveal the pane containing the first invalid field on small screens.
		const invalid = currentForm.querySelector("input:invalid, select:invalid, textarea:invalid");
		if (invalid) {
			invalid.reportValidity();
			return;
		}
		void run(async () => {
			const fields = values();
			if (privateMode) {
				const notice = draftSession.diverged ? "项目文件在暂存后改过。继续会用这份私稿覆盖修改，取消可先查看版本历史。\n\n" : "";
				if (!confirm(notice + (fields.draft
					? "将私稿写入项目目录并移出私稿箱？草稿不会显示在网页上，但提交到公开仓库后源文件可见。"
					: "将这份私稿作为公开文章写入项目并移出私稿箱？不会自动提交或推送。"))) return;
			}
			currentForm.inert = true;
			try {
				if (privateMode) await draftSession.verify();
				const persisted = await persist(fields);
				if (draftSession && persisted?.id) await draftSession.saved(persisted.id);
				dirty = false;
				await navigate(current);
				toast("已保存到本地");
			} finally {
				if (currentForm) currentForm.inert = false;
			}
		});
	};
	currentForm.onsubmit = event => { event.preventDefault(); save(); };
}

// Load local covers only when the row approaches the viewport. Detached
// lists are discarded and a pair of decoders share the work during scrolling.
const coverCache = new WeakMap();
const visibleImages = new Set();
let decoding = 0;
const thumbnails = new IntersectionObserver(entries => {
	for (const { target, isIntersecting } of entries) {
		if (isIntersecting && target.isConnected) visibleImages.add(target);
		else visibleImages.delete(target);
	}
	pumpImages();
}, { rootMargin: "100px 0px" });

function stopImages() {
	thumbnails.disconnect();
	visibleImages.clear();
}

async function loadTile(img) {
	const item = loaded.items[Number(img.dataset.tile)];
	const size = layout === "grid" ? "card" : "list";
	const album = current === "albums";
	const src = sourceOf(item);
	let cached = coverCache.get(item);
	if (!cached) coverCache.set(item, cached = {});
	try {
		cached[size] ??= api(album ? "albumPhoto" : "postImage", { id: item.id, name: src, src, size });
		const data = await cached[size];
		if (!img.isConnected) return;
		img.src = data.src;
		await img.decode();
		if (img.isConnected) img.classList.add("ready");
	} catch {
		// Keep the type icon if the original image isn't available locally.
		delete cached[size];
	}
}

function pumpImages() {
	while (decoding < 2 && visibleImages.size) {
		const [img] = visibleImages;
		visibleImages.delete(img);
		thumbnails.unobserve(img);
		if (!img.isConnected) continue;
		decoding++;
		void loadTile(img).finally(() => {
			decoding--;
			pumpImages();
		});
	}
}

function sourceOf(item) {
	if (current === "posts") return item.image;
	if (current === "friends") return item.imgurl;
	return item.cover;
}

function cover(item, index) {
	if (current === "diary") {
		const date = new Date(item.date);
		if (!Number.isNaN(date.valueOf())) return `<span class="art calendar" aria-hidden="true">
			<span>${date.getMonth() + 1} 月</span><b>${date.getDate()}</b></span>`;
	}
	const src = sourceOf(item);
	const local = src && !/^(?:[a-z]+:|\/\/)/i.test(src);
	return `<span class="art">${icon(views[current][1])}${local ? `<img data-tile="${index}" alt="" decoding="async">` : ""}</span>`;
}

function status(label, tone) {
	return `<span class="state ${tone}"><i></i>${escape(label)}</span>`;
}

function detail(values) {
	return values.filter(Boolean).map(val => `<span>${escape(val)}</span>`).join("");
}

function row(item, index) {
	let name, info, state, meta, time;
	const grid = layout === "grid";
	switch (current) {
		case "posts":
			name = item.title;
			info = detail([item.category || "未分类", item.series || item.tags?.slice(0, 2).map(tag => "#" + tag).join("  ")]);
			state = item.draft ? status("草稿", "pending") : status("公开", "live");
			time = item.published;
			break;
		case "anime": {
			name = item.title;
			info = detail([item.year, item.studio]);
			state = status(statuses[item.status], { watching: "current", completed: "live", planned: "muted" }[item.status]);
			time = item.progress + " / " + (item.totalEpisodes || "待定") + " 集";
			meta = item.rating > 0 ? `<span class="rating">${icon("star")}${Number(item.rating).toFixed(1)}</span>` : "";
			break;
		}
		case "friends":
			name = item.title;
			info = detail([item.siteurl, item.desc]);
			time = item.tags?.join(" · ");
			break;
		case "albums":
			name = item.title;
			state = item.hidden ? status("隐藏", "muted") : status("公开", "live");
			info = detail([item.files.length + " 张照片", item.location]);
			time = item.date;
			break;
		case "diary":
			name = item.content;
			info = detail([item.location, item.mood, item.tags?.join(" · ")]) || "日记";
			time = new Date(item.date).toLocaleDateString("sv-SE");
			break;
		case "music":
			return `<div class="row song"><span>${String(index + 1).padStart(2, "0")}</span><b>${escape(item.title)}</b><span>${escape(item.artist)}</span></div>`;
	}
	const pin = item.pinned ? `<span class="pinned" title="置顶" aria-label="置顶">${icon("bookmark-outline")}</span>` : "";
	return `<button class="row entry" data-index="${index}" type="button">
		${cover(item, index)}
		<span class="entry-text"><span class="name">${pin}<b title="${escape(name)}">${escape(name)}</b></span><span class="meta">${info}</span></span>
		${meta ?? ""}${state ?? ""}
		<span class="date">${escape(time)}</span>
		${grid ? "" : `<span class="edit-link">${icon("edit-outline")}</span>`}
	</button>`;
}

function filteredItems() {
	const keyword = query.trim().toLowerCase();
	const result = [];
	for (const [index, item] of loaded.items.entries()) {
		if (current === "posts" && filter !== "all" && (filter === "draft") !== item.draft) continue;
		if (current === "anime" && filter !== "all" && filter !== item.status) continue;
		if (category && item.category !== category) continue;
		if (keyword && ![item.title, item.artist, item.content, item.category, item.series, item.tags?.join(" "),
			item.siteurl, item.studio, item.genre?.join(" "), item.location, item.year].join(" ").toLowerCase().includes(keyword)) continue;
		result.push(index);
	}
	if (order === "old") result.reverse();
	return result;
}

function rows() {
	stopImages();
	const result = filteredItems();
	const total = result.length;
	const caps = { posts: 24, anime: 36, albums: 24, diary: 24, music: 50, friends: 30 };
	const limit = caps[current];
	page = Math.max(0, Math.min(page, Math.ceil(total / limit) - 1));
	const wrap = $("#rows");
	wrap.dataset.layout = layout;
	const from = page * limit;
	const range = result.slice(from, from + limit);
	const titleRow = current === "music" ? '<div class="row titles song"><span>#</span><span>歌曲</span><span>歌手</span></div>' : "";
	if (!range.length) {
		const empty = !loaded.items.length;
		const message = empty ? "还没有" + views[current][0] : "没有找到匹配的" + (current === "music" ? "歌曲" : views[current][0]);
		wrap.innerHTML = `<div class="empty">${icon(empty ? views[current][1] : "search")}<h2>${message}</h2>
			${empty ? "" : btn("clear", "清空筛选", "close", "secondary")}</div>`;
		if (!empty) $("#clear").onclick = () => { query = category = ""; filter = "all"; renderList(); };
	} else {
		wrap.innerHTML = titleRow + range.map(i => row(loaded.items[i], i)).join("");
		for (const img of wrap.querySelectorAll("img[data-tile]")) thumbnails.observe(img);
	}
	const jump = $("#jump");
	if (jump) {
		const last = Math.ceil(total / limit);
		jump.hidden = last <= 1;
		const select = jump.querySelector("select");
		select.innerHTML = Array.from({ length: last }, (_, n) =>
			`<option value="${n}" ${page === n ? "selected" : ""}>第 ${n + 1} / ${last} 页</option>`).join("");
		select.onchange = () => { page = Number(select.value); rows(); };
		jump.querySelector(".jump-summary").textContent = `${from + 1} – ${from + range.length} 首`;
	}
	const pages = $("#pages");
	pages.innerHTML = total > limit ? `<span>${from + 1} – ${from + range.length} / ${total} ${units[current]}</span>
		${iconButton("上一页", "chevron-left", `id="prev" ${!page ? "disabled" : ""}`)}
		${iconButton("下一页", "chevron-right", `id="next" ${from + limit >= total ? "disabled" : ""}`)}` : "";
	pages.onclick = event => {
		const b = event.target.closest("button");
		if (!b) return;
		page += b.id === "prev" ? -1 : 1;
		rows();
		$(".tools").scrollIntoView({ block: "start" });
		$(".search input").focus({ preventScroll: true });
	};
	const count = $(".page-heading .total");
	count.textContent = total === loaded.items.length ? total : `${total} / ${loaded.items.length}`;
	count.title = `当前显示 ${total} ${units[current]}，共 ${loaded.items.length} ${units[current]}`;
	$("#matches").textContent = count.title;
}

function listTabs(items) {
	const tabs = [];
	if (current === "posts") {
		const drafts = items.filter(entry => entry.draft).length;
		tabs.push(["public", "公开", items.length - drafts], ["draft", "草稿", drafts]);
	} else if (current === "anime") {
		for (const [value, label] of Object.entries(statuses)) {
			tabs.push([value, label, items.filter(item => item.status === value).length]);
		}
	}
	if (!tabs.length) return "";
	tabs.unshift(["all", "全部", items.length]);
	return `<div class="tabs" role="group" aria-label="按状态筛选">${tabs.map(([key, label, n]) =>
		`<button type="button" data-filter="${key}" aria-pressed="${key === filter}">${label}<span>${n}</span></button>`).join("")}</div>`;
}

function renderList() {
	const [title, , add] = views[current];
	const items = loaded.items;
	const note = {
		diary: "日记的展示范围沿用博客设置。",
		albums: "隐藏相册只会停止展示，图片地址仍可公开访问。",
		music: "采用本机筛选的歌单。刷新后可先核对数量，再决定是否替换。",
	};
	const prompt = {
		posts: "搜索文章、标签或系列", friends: "搜索名称或网址", music: "搜索歌名或歌手",
		diary: "搜索日记或地点", anime: "搜索番剧、类型或制作公司", albums: "搜索相册或地点",
	};
	const action = add ? btn("add", add, "add", "primary") : btn("refresh", "重新筛选歌单", "sync", "primary");
	const display = current in layouts ? `<div class="view-mode" role="group" aria-label="排列方式">
		${iconButton("列表视图", "view-list-outline", 'data-layout="list"')}
		${iconButton("封面视图", "grid-view-outline", 'data-layout="grid"')}
	</div>` : "";
	const categories = current === "posts" ? [...new Set(items.map(item => item.category).filter(Boolean))] : [];
	if (!categories.includes(category)) category = "";
	const select = categories.length ? `<label class="select-filter">${icon("filter-list")}
		<select aria-label="按分类筛选"><option value="">全部分类</option>
		${categories.map(name => `<option ${name === category ? "selected" : ""} value="${escape(name)}">${escape(name)}</option>`).join("")}
		</select><span aria-hidden="true"></span>${icon("keyboard-arrow-down")}</label>` : "";
	main.dataset.kind = current;
	main.innerHTML = header(title, items.length, action) + `<div id="message"></div>
		<div class="tools">
			${listTabs(items)}
			${current === "music" ? `<label id="jump" hidden><span class="select-shell"><select aria-label="跳转到歌单页"></select>${icon("keyboard-arrow-down")}</span><span class="jump-summary"></span></label>` : ""}
			<div class="filters">
				<label class="search">${icon("search")}<input type="search" aria-label="搜索" autocomplete="off" placeholder="${prompt[current]}" value="${escape(query)}"><kbd>/</kbd></label>
				${select}
				${current === "posts" ? iconButton("切换文章排序", "arrow-downward", 'id="sort"') : ""}
				${display}
			</div>
		</div>
		<button type="button" id="clear-category" hidden></button>
		<div class="sr" id="matches" role="status"></div>
		<div id="rows" class="list"></div><div id="pages"></div>
		<p class="list-note">${note[current] ?? (current === "posts" ? "加密文章单独维护。草稿只控制页面展示。" : "")}</p>`;
	const search = $(".search input");
	search.oninput = () => { query = search.value; page = 0; rows(); };
	for (const button of main.querySelectorAll("[data-filter]")) button.onclick = () => {
		filter = button.dataset.filter;
		page = 0;
		for (const other of main.querySelectorAll("[data-filter]")) other.setAttribute("aria-pressed", String(other === button));
		rows();
	};
	if (select) {
		const field = $(".select-filter select");
		const clear = $("#clear-category");
		const indicate = () => {
			field.title = category || "全部分类";
			field.nextElementSibling.textContent = field.title;
			clear.hidden = !category;
			clear.innerHTML = escape(category) + icon("close");
			clear.setAttribute("aria-label", "清除分类筛选 " + category);
		};
		field.onchange = () => { category = field.value; indicate(); page = 0; rows(); };
		clear.onclick = () => { field.value = ""; field.onchange(); field.focus(); };
		indicate();
	}
	const sort = $("#sort");
	if (sort) {
		const label = () => {
			sort.setAttribute("aria-pressed", String(order === "old"));
			sort.title = order === "old" ? "最早发布在前，点击切换为最新在前" : "最新发布在前，点击切换为最早在前";
			sort.setAttribute("aria-label", sort.title);
		};
		label();
		sort.onclick = () => { order = order === "old" ? "new" : "old"; page = 0; label(); rows(); };
	}
	const modes = main.querySelectorAll("button[data-layout]");
	const mark = () => {
		for (const el of modes) el.setAttribute("aria-pressed", String(el.dataset.layout === layout));
	};
	mark();
	for (const button of modes) button.onclick = () => {
		if (layout === button.dataset.layout) return;
		layout = button.dataset.layout;
		remember("layout:" + current, layout);
		mark();
		rows();
	};
	$("#rows").onclick = event => {
		const button = event.target.closest("[data-index]");
		if (button) void run(() => edit(Number(button.dataset.index)));
	};
	if (add) $("#add").onclick = () => run(() => edit(null));
	else $("#refresh").onclick = () => run(refreshMusic);
	rows();
}

async function edit(index) {
	const item = loaded.items[index];
	listPosition = { y: window.scrollY, index, id: item?.id };
	if (current !== "posts" && current !== "albums") return editItem(index, item ?? {});
	const [{ bindPickers }, post, drafts] = await Promise.all([
		import("./pickers.js"),
		current === "posts" && item ? api("post", { id: item.id }) : null,
		current === "posts" ? import("./drafts.js") : null,
	]);
	if (current === "posts") editPost(post, drafts);
	else editAlbum(item);
	bindPickers(currentForm, screenScope.signal, { icon, today });
}

async function resumePrivate(item) {
	const [{ bindPickers }, drafts, data] = await Promise.all([import("./pickers.js"), import("./drafts.js"), api("posts")]);
	let post;
	if (item?.postId) {
		try { post = await api("post", { id: item.postId }); }
		catch {
			if (!confirm("原文无法打开。要将私稿作为独立的新文章打开吗？")) return;
		}
	}
	current = "posts";
	loaded = data;
	listPosition = null;
	editPost(post, drafts, item, true);
	bindPickers(currentForm, screenScope.signal, { icon, today });
}

async function navigate(kind) {
	if (dirty && !confirm(draftSession ? "未写入的修改将保留在私稿箱，确认返回？" : "还有未保存的修改。要放弃这些修改并离开吗？")) return;
	if (dirty && draftSession) await draftSession.flush();
	const restore = currentForm && current === kind && listPosition;
	const data = ["drafts", "resources", "backups"].includes(kind) ? {} : await (["anime", "diary", "friends"].includes(kind) ? api("list", { kind }) : api(kind));
	if (kind !== current) { query = category = ""; filter = "all"; order = "new"; page = 0; }
	reset();
	current = kind;
	layout = current in layouts ? preference("layout:" + current, layouts[current]) : "list";
	breadcrumb();
	loaded = kind === "music" ? { items: data.tracks } : data;
	for (const button of nav.querySelectorAll("button")) {
		if (button.dataset.view === kind) button.setAttribute("aria-current", "page");
		else button.removeAttribute("aria-current");
	}
	if (kind === "drafts") return (await import("./drafts.js")).showDrafts(main, header, resumePrivate, run);
	if (kind === "backups") return (await import("./data.js")).showBackups({ main, header, api, run, toast, navigate, signal: screenScope.signal });
	if (kind === "resources") return (await import("./resources.js")).showResources({ main, header, api, run, toast, signal: screenScope.signal });
	if (kind === "check") return showChecks(data);
	if (kind === "posts") {
		const button = nav.querySelector('[data-view="drafts"]');
		import("./drafts.js").then(async m => {
			const count = await m.draftCount();
			if (count && !migratedDrafts && m.autoBackup()) {
				migratedDrafts = true;
				void m.backupExisting(api).catch(error => toast("部分私稿未能备份到磁盘。" + error.message, true));
			}
			button.querySelector("span").textContent = "私稿箱" + (count ? " · " + count : "");
			if (count && current === "posts" && !currentForm) {
				const hint = $("#message");
				hint.innerHTML = `<button class="draft-alert" type="button">${icon("history")}私稿箱有 ${count} 份未写入的内容，点击查看${icon("chevron-right")}</button>`;
				hint.querySelector("button").onclick = () => run(() => navigate("drafts"));
			}
		}).catch(() => toast("本机存储不可用，无法读取私稿", true));
	}
	renderList();
	if (restore) {
		window.scrollTo(0, restore.y);
		const index = restore.id == null ? restore.index : loaded.items.findIndex(item => item.id === restore.id);
		const target = index == null ? $("#add") : $(`[data-index="${index}"]`);
		target?.focus({ preventScroll: true });
		target?.scrollIntoView({ block: "nearest" });
	}
}

async function refreshMusic() {
	$("#message").innerHTML = '<p class="result" role="status">正在核对歌单和播放权限，现有歌单保持不变…</p>';
	try {
		const { before, after, counts, id } = await api("refreshMusic");
		$("#message").innerHTML = `<div class="result">${icon("queue-music")}<div><h2>${before} 首 → ${after} 首</h2>
			<p>共 ${counts.total} 首，排除 VIP ${counts.vip} 首、另购 ${counts.paid} 首和不可用 ${counts.unavailable} 首。</p></div>
			${btn("cancel","保留原歌单")}${btn("apply","替换本地歌单","check","primary")}</div>`;
		$("#cancel").onclick = renderList;
		$("#apply").onclick = () => run(async () => {
			loaded.items = (await api("applyMusic", { id })).tracks;
			renderList();
			toast("已更新本地清单");
		});
	} catch (error) {
		$("#message").textContent = "";
		throw error;
	}
}

async function showChecks(report) {
	const { count, drafts, tracks, changes, issues } = report;
	const checks = [["公开文章", count - drafts, "article-outline"], ["草稿", drafts, "drafts-outline"],
		["可用曲目", tracks ?? "—", "headphones-outline"], ["变动文件", changes ?? "—", "folder-outline"]];
	main.dataset.kind = "check";
	main.innerHTML = header("发布前检查", null, btn("check", "重新检查", "sync", "primary")) +
		`<section id="local-report"><section class="summary ${issues.length ? "warn" : ""}">
			${icon(issues.length ? "error-outline" : "check-circle")}
			<div><h2>${issues.length ? issues.length + " 项需要确认" : "未发现需要处理的问题"}</h2>
			<p>已检查文章、图片、站内链接和 Git 工作区。检查不会修改文件。</p></div></section>
			${issues.length ? `<ul class="issues">${issues.map(issue => `<li>${icon("error-outline")}<span>${escape(issue)}</span></li>`).join("")}</ul>` : ""}
			<dl class="checks">${checks.map(([key, value, glyph]) =>
				`<div><dt>${icon(glyph)}${key}</dt><dd>${value}</dd></div>`).join("")}</dl>
		</section>`;
	$("#check").onclick = () => run(() => navigate("check"));
	const signal = screenScope.signal;
	const { showPublish } = await import("./publish.js");
	if (signal.aborted) return;
	return showPublish({ main,api,toast,signal,refresh:async tab => {
		if (signal.aborted) return;
		const reveal = await navigate("check");
		reveal?.(tab);
	} });
}

const uploader = `<input type="file" id="file" accept="image/png,image/jpeg,image/webp,image/avif" multiple hidden>
	<button type="button" class="drop" id="drop">${icon("cloud-upload-outline")}拖入图片或点击上传<small>保存时转换为 WebP</small></button>`;

function enableImages(receive) {
	const input = $("#file");
	const add = files => {
		const names = [];
		for (const file of files) {
			const total = [...uploads.values()].reduce((n, upload) => n + upload.file.size, 0);
			if (!["image/png", "image/jpeg", "image/webp", "image/avif"].includes(file.type) ||
				file.size > 12 * 1024 * 1024 || total + file.size > 20 * 1024 * 1024 || uploads.size >= 20) {
				toast("请分批添加 JPG、PNG、WebP 或 AVIF 图片。单张最多 12 MB，每批最多 20 张、20 MB。", true);
				break;
			}
			const name = "photo-" + crypto.randomUUID().replaceAll("-", "").slice(0, 16) + ".webp";
			uploads.set(name, { file, url: URL.createObjectURL(file) });
			names.push(name);
		}
		if (names.length) {
			changed();
			receive(names);
		}
		input.value = "";
	};
	$("#drop").onclick = () => input.click();
	input.onchange = () => add(input.files);
	currentForm.ondragover = event => {
		if (!event.dataTransfer.types.includes("Files")) return;
		event.preventDefault();
		$("#drop").classList.add("drag");
	};
	currentForm.ondragleave = () => $("#drop").classList.remove("drag");
	currentForm.ondrop = event => {
		if (!event.dataTransfer.files.length) return;
		event.preventDefault();
		$("#drop").classList.remove("drag");
		add(event.dataTransfer.files);
	};
	currentForm.onpaste = event => {
		if (event.clipboardData.files.length) {
			event.preventDefault();
			add(event.clipboardData.files);
		}
	};
}

async function encodeImages(used = () => true) {
	const files = [];
	for (const [name, { file }] of uploads) {
		if (!used(name)) continue;
		const data = await new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result.split(",")[1]);
			reader.onerror = () => reject(new Error("无法读取图片"));
			reader.readAsDataURL(file);
		});
		files.push({ name, data });
	}
	return files;
}

async function showImage(element, src, id, album = false) {
	element.hidden = true;
	element.dataset.source = src || "";
	if (!src || /^(?:[a-z]+:|\/\/)/i.test(src)) return;

	// Reuse each local image while editing, including across live preview updates.
	const path = src.split(/[?#]/, 1)[0];
	const file = uploads.get(path.replace(/^\.\/images\//, ""));
	const key = JSON.stringify([album, id, path]);
	let request;
	try {
		if (!file) {
			request = previewImages.get(key) ?? api(album ? "albumPhoto" : "postImage", { id, name: path, src: path });
			previewImages.set(key, request);
		}
		const url = file?.url ?? (await request).src;
		if (!element.isConnected || element.dataset.source !== src) return;
		element.src = url;
		element.hidden = false;
	} catch {
		if (request && previewImages.get(key) === request) previewImages.delete(key);
	}
}

function gallery(files, selected, pick, id) {
	const parent = $("#photos");
	parent.replaceChildren();
	for (const name of files) {
		const button = document.createElement("button");
		button.type = "button";
		const image = new Image();
		image.alt = name;
		button.setAttribute("aria-pressed", String(name === selected));
		button.append(image, name === selected ? "当前封面" : "设为封面");
		button.onclick = () => {
			pick(name);
			changed();
			for (const other of parent.children) {
				other.setAttribute("aria-pressed", String(other === button));
				other.lastChild.textContent = other === button ? "当前封面" : "设为封面";
			}
		};
		parent.append(button);
		void showImage(image, name, id, true);
	}
}

function editPost(post, drafts, recovery = null, asPrivate = false) {
	const data = post?.data ?? { draft: true, comment: true, published: today() };
	const options = (key, list) => `<datalist id="${key}">${[...new Set(list.filter(Boolean))].map(value =>
		`<option value="${escape(value)}"></option>`).join("")}</datalist>`;
	const tools = [
		["heading", "二级标题", "format-h2"], ["bold", "加粗", "format-bold"], ["italic", "斜体", "format-italic"],
		["list", "项目列表", "format-list-bulleted"], ["quote", "引用", "format-quote"], ["code", "代码", "code"],
		["code-note", "代码旁注", "add-comment-outline"], ["link", "链接", "link"], ["image", "插入图片", "image-outline"],
	];
	editor(post ? "编辑文章" : "新建文章", `<div class="edit-layout">
		<section class="editor" aria-label="文章编辑器">
			<input class="title" name="title" required maxlength="240" aria-label="标题" placeholder="文章标题" value="${escape(data.title)}">
			<div class="toolbox" role="group" aria-label="Markdown 格式">${tools.map(([key, label, symbol]) =>
				iconButton(label, symbol, `data-tool="${key}"`)).join("")}</div>
			<div class="paper">
				<textarea id="body" aria-label="Markdown 正文" name="body" placeholder="开始写作…" spellcheck="false"></textarea>
				<div class="preview-pane" hidden>
					<div class="preview-bar" role="group" aria-label="预览选项"></div>
					<article class="preview" aria-label="正文预览"></article>
				</div>
			</div>
			<footer><div class="writing-tools">
				${iconButton("版本历史", "history", 'id="draft-history"')}
				<button type="button" id="layout-check" title="文章排版检查" aria-label="文章排版检查" aria-controls="layout-panel" aria-expanded="false">${icon("fact-check-outline")}<span>排版检查</span></button>
				<button type="button" id="keep-draft" aria-label="存入私稿" title="存入私稿">${icon("save-as-outline")}<span>存入私稿</span></button>
				<button type="button" id="project-save" aria-label="写入项目" title="写入项目" hidden>${icon("folder-open-outline")}写入项目</button>
				<span id="hint">Markdown</span>
			</div><span id="wordcount"></span></footer>
		</section>
		<aside class="options" id="layout-panel" aria-label="文章排版检查" hidden></aside>
		<section class="fields options" id="post-options" aria-label="文章设置">
			<div class="options-title"><h2>文章设置</h2>${iconButton("收起文章设置", "close", 'id="hide-settings"')}</div>
			<div class="options-body">
				<section>
					<div class="toggles">
						${field("draft","草稿",data.draft,"check")}
						${field("pinned","置顶",data.pinned,"check")}
						${field("comment","评论",data.comment,"check")}
					</div>
					${post ? `<div class="filename" title="${escape(post.id)}">${icon("description-outline")}<span>${escape(post.id)}</span></div>` :
						field("permalink","固定链接标识", "", "text", 'required placeholder="my-first-post"')}
					<div class="pair">${field("published","发布日期",data.published,"date","required")}${field("updated","更新日期",data.updated,"date")}</div>
					${field("category","分类",data.category,"combo",'data-options="categories" placeholder="选择或输入分类"')}${options("categories",loaded.items.map(item=>item.category))}
					${field("tags","标签",data.tags,"text",'placeholder="多个标签用逗号分隔"')}
				</section>
				<section>
					<h3>文章封面</h3>
					<div class="cover-box"><img id="cover" alt="封面预览" hidden>${uploader}</div>
					${field("image","封面路径",data.image,"text",'placeholder="./images/cover.webp"')}
					<div class="photos" id="photos"></div>
				</section>
				<details ${data.series ? "open" : ""}><summary>系列文章${icon("keyboard-arrow-down")}</summary>
					<div class="pair series">${field("series","系列",data.series,"combo",'data-options="series" placeholder="选择或输入系列"')}${field("seriesOrder","系列顺序",data.seriesOrder,"number",'min="1"')}</div>
					${options("series",loaded.items.map(item=>item.series))}
				</details>
				<details ${data.description ? "open" : ""}><summary>文章摘要${icon("keyboard-arrow-down")}</summary>
					<textarea name="description" rows="4" aria-label="文章摘要" placeholder="简要介绍这篇文章…">${escape(data.description)}</textarea>
				</details>
				<p class="list-note">仅保存到本机。草稿会从博客页面隐藏，推送到公开仓库后源码仍可见。</p>
			</div>
		</section>
	</div>`, async fields => {
		const { body, ...meta } = fields;
		const photos = await encodeImages(name => body.includes("./images/" + name) || meta.image === "./images/" + name);
		let linkStamp;
		if (post && post.data.title !== meta.title) {
			const preview = await api("linkedTitles",{id:post.id});
			if (preview.titles.length && !confirm("下列文章使用了旧标题双链，将一并改为稳定路径。确认保存？\n" + preview.titles.join("\n")))
				throw new Error("已取消保存，编辑内容仍在");
			linkStamp = preview.stamp;
		}
		const saved = await api("savePost", { id: post?.id, version: post?.version, body, data: meta, uploads: photos, linkStamp });
		if (filter !== "all" && (filter === "draft") !== meta.draft) filter = "all";
		if (category && category !== meta.category) category = "";
		query = "";
		return saved;
	});
	const body = $("#body");
	body.value = post?.body ?? "";
	const image = currentForm.elements.image;
	currentForm.elements.series.addEventListener("change", e => {
		if (!e.target.value.trim()) currentForm.elements.seriesOrder.value = "";
	});
	const refreshCover = () => showImage($("#cover"), image.value, post?.id);
	image.onchange = refreshCover;
	void refreshCover();

	const optionsPanel = $("#post-options");
	const settings = $("#settings");
	const area = $(".preview-pane");
	const form = currentForm;
	const signal = screenScope.signal;
	let mode = "edit";
	let timer, previewLoader, layoutCheck;
	const update = () => $("#wordcount").textContent = body.value.replace(/\s/g, "").length.toLocaleString() + " 字符";
	function showOptions(show) {
		layoutCheck?.hide();
		if (show && mode === "split" && compact.matches) changeMode("edit");
		optionsPanel.hidden = !show;
		settings.setAttribute("aria-expanded", String(show));
		form.classList.toggle("with-options", show);
	}
	showOptions(!narrow.matches);
	const checkButton = $("#layout-check");
	const closeCheck = () => {
		showOptions(!narrow.matches && mode !== "split");
		checkButton.focus();
	};
	checkButton.onclick = async () => {
		if (!$("#layout-panel").hidden) return closeCheck();
		try {
			const { createLayoutCheck } = await import("./typography.js");
			if (signal.aborted) return;
			layoutCheck ??= createLayoutCheck({
				form, body, signal, api, close: closeCheck,
				showImage: (img, src) => showImage(img, src, post?.id),
				locate: async item => {
					if (narrow.matches) showOptions(false);
					if (mode === "preview") changeMode("edit");
					const preview = await getPreview();
					if (!signal.aborted) preview?.locateSource(item.offset, true);
				},
			});
			if (mode === "split" && compact.matches) changeMode("edit");
			showOptions(false);
			form.classList.add("with-options");
			layoutCheck.show();
		} catch (error) { toast(error.message, true); }
	};
	settings.onclick = () => showOptions(optionsPanel.hidden);
	$("#hide-settings").onclick = () => { showOptions(false); settings.focus(); };
	form.addEventListener("invalid", e => {
		const details = e.target.closest("details");
		if (details) details.open = true;
		showOptions(optionsPanel.contains(e.target) || (!narrow.matches && !optionsPanel.hidden));
	}, true);
	narrow.addEventListener("change", () => {
		showOptions(!narrow.matches);
		if (mode === "split" && narrow.matches) changeMode("edit");
	}, { signal });
	compact.addEventListener("change", () => {
		if (compact.matches && mode === "split") showOptions(false);
	}, { signal });
	signal.addEventListener("abort", () => clearTimeout(timer));

	function getPreview() {
		previewLoader ??= import("./preview.js").then(({ createPreview }) => {
			if (signal.aborted) return;
			return createPreview({ form, body, signal, edit: () => changeMode("edit"),
				render: (body, full) => api("preview", { body, full }),
				showImage: (img, src) => showImage(img, src, post?.id),
			});
		});
		return previewLoader;
	}
	async function renderPreview() {
		try {
			await (await getPreview())?.refresh();
		} catch (e) { if (!signal.aborted) toast(e.message, true); }
	}
	function changeMode(next) {
		clearTimeout(timer);
		mode = next;
		form.dataset.mode = mode;
		if (narrow.matches || mode === "split") showOptions(false);
		body.hidden = mode === "preview";
		area.hidden = mode === "edit";
		$("#preview").setAttribute("aria-pressed", String(mode === "preview"));
		$("#split").setAttribute("aria-pressed", String(mode === "split"));
		$("#edit-mode").setAttribute("aria-pressed", String(mode === "edit"));
		$("#hint").textContent = mode === "edit" ? "Markdown" : "快速预览";
		if (!area.hidden) void renderPreview();
	}
	$("#edit-mode").onclick = () => changeMode("edit");
	$("#split").onclick = () => changeMode(mode === "split" ? "edit" : "split");
	$("#preview").onclick = () => changeMode(mode === "preview" ? "edit" : "preview");
	body.oninput = () => {
		update();
		if (mode === "split") {
			clearTimeout(timer);
			timer = setTimeout(renderPreview, area.querySelector("iframe:not([hidden])") ? 620 : 320);
		}
	};
	update();
	changeMode("edit");
	function insert(value) {
		const keepSettings = narrow.matches && !optionsPanel.hidden;
		if (mode === "preview") changeMode("edit");
		body.setRangeText(value, body.selectionStart, body.selectionEnd, "end");
		if (keepSettings) showOptions(true);
		else body.focus();
		body.dispatchEvent(new Event("input", { bubbles: true }));
	}
	for (const button of main.querySelectorAll("[data-tool]")) button.onclick = () => {
		const selected = body.value.slice(body.selectionStart, body.selectionEnd);
		const key = button.dataset.tool;
		if (key === "image") return $("#file").click();
		if (key === "code-note") {
			const edit = codeNoteEdit(body.value, body.selectionStart, body.selectionEnd);
			if (!edit) return toast("请在完整的代码块内放置光标或选择连续几行");
			if (edit.insert) {
				body.setRangeText(edit.insert, edit.at, edit.at, "end");
				body.dispatchEvent(new Event("input", { bubbles: true }));
			}
			body.focus();
			body.setSelectionRange(edit.from, edit.to);
			if (mode === "split") area.querySelector('[data-full="true"][aria-pressed="false"]')?.click();
			return;
		}
		const fence = String.fromCharCode(96).repeat(3);
		insert({
			heading: "\n## " + (selected || "标题") + "\n",
			bold: "**" + (selected || "加粗文字") + "**",
			italic: "*" + (selected || "斜体文字") + "*",
			list: "\n- " + (selected || "列表项").replaceAll("\n","\n- ") + "\n",
			code: "\n" + fence + "\n" + selected + "\n" + fence + "\n",
			quote: "\n> " + (selected || "引用文字").replaceAll("\n","\n> ") + "\n",
			link: "[" + (selected || "链接文字") + "](https://)",
		}[key]);
	};
	function redrawPhotos() {
		gallery([...uploads.keys()], image.value.replace("./images/", ""), name => {
			image.value = "./images/" + name;
			void refreshCover();
		});
	}
	enableImages(names => {
		insert(names.map(name => "\n![图片](./images/" + name + ")\n").join(""));
		redrawPhotos();
	});
	function capture() {
		const data = {};
		for (const field of form.elements) {
			if (!field.name || field.name === "body") continue;
			data[field.name] = field.type === "checkbox" ? field.checked : field.value;
		}
		return { data, body: body.value, time: Date.now(), files: Array.from(uploads, ([name, { file }]) => ({ name, file })) };
	}
	function restore(snap) {
		for (const [name, value] of Object.entries(snap.data)) {
			const field = form.elements.namedItem(name);
			if (!field) continue;
			if (field.type === "checkbox") field.checked = value;
			else field.value = value;
			if (field.hasAttribute("data-date")) field.dispatchEvent(new Event("input"));
		}
		for (const item of uploads.values()) URL.revokeObjectURL(item.url);
		uploads.clear();
		for (const { name, file } of snap.files) uploads.set(name, { file, url: URL.createObjectURL(file) });
		body.value = snap.body;
		body.dispatchEvent(new Event("input", { bubbles: true }));
		if (mode === "preview") void renderPreview();
		if (snap.data.series) form.elements.series.closest("details").open = true;
		if (snap.data.description) form.elements.description.closest("details").open = true;
		redrawPhotos();
		void refreshCover();
	}
	privateMode = asPrivate;
	if (privateMode) {
		$("#keep-draft").hidden = true;
		$("#project-save").hidden = false;
		$("#project-save").onclick = () => save(true);
		const button = form.querySelector("button[type=submit]");
		button.title = "存入私稿箱 (Ctrl + S)";
		button.querySelector("span").textContent = "保存私稿";
	}
	draftSession = drafts.trackDraft({ form, post, signal, capture, restore, recovery, toast, privateMode, api });
	if (recovery) dirty = false;
	if (!post) $(".title").focus();
}

function itemLayout(content, side) {
	return `<div class="fields item-layout">
		<div class="item-main">${content}</div>
		<aside class="item-side">${side}</aside>
	</div>`;
}

function editAlbum(item) {
	let cover = item?.cover;
	const files = item?.files ?? [];
	const data = item ?? { date: today() };
	const photos = `<section class="field-group">
		<div class="full">${field("title","相册名称",data.title,"text",'required placeholder="给相册取个名字"')}</div>
		<div class="full">${uploader}</div>
		<div id="photos" class="photos full"></div>
		<p class="muted full">点击照片可将它设为相册封面。</p>
	</section>`;
	const settings = `<h2>相册设置</h2>
		${field("id","相册标识",data.id,"text",item ? "disabled" : 'required placeholder="my-album"')}
		${field("date","日期",data.date,"date","required")}
		${field("location","地点",data.location)}
		${field("tags","标签",data.tags,"text",'placeholder="多个标签用逗号分隔"')}
		${field("description","简介",data.description,"textarea")}
		<div class="toggles">${field("hidden","隐藏相册",data.hidden,"check")}</div>
		<p class="muted">隐藏后，知道图片地址的人仍可查看照片。</p>`;
	editor(item ? "编辑相册" : "新建相册", itemLayout(photos, settings), async values => {
		await api("saveAlbum", { id: item?.id, version: item?.version, data: values, cover, uploads: await encodeImages() });
	});
	const show = () => gallery([...(item?.cover ? [item.cover] : []), ...files, ...uploads.keys()], cover, name => cover = name, item?.id);
	show();
	enableImages(names => { cover ??= names[0]; show(); });
}

function editItem(index, data) {
	const value = (key, label, type, attrs = "", defaultValue = "", wide = "") =>
		field(key, label, data[key] ?? defaultValue, type, attrs, wide);
	const tags = value("tags","标签","text",'placeholder="多个标签用逗号分隔"');
	let content, side;
	if (current === "anime") {
		content = `<section class="field-group">
				<h2 class="full">观看记录</h2>
				${value("status","追番状态","status","","planned")}
				${value("rating","评分（满分 10）","number",'min="0" max="10" step="0.1" required',0)}
				${value("progress","已看集数","number",'min="0" required',0)}
				${value("totalEpisodes","总集数","number",'min="0" required',0)}
				${value("startDate","开始时间")}${value("endDate","完成时间")}
			</section>
			<section class="field-group">
				<h2 class="full">番剧信息</h2>
				${value("title","番剧名称","text","required","","full")}
				${value("year","年份")}${value("episodes","集数说明")}
				${value("studio","制作公司")}${value("genre","类型","text",'placeholder="多个类型用逗号分隔"')}
				${value("link","详情链接","url",'placeholder="https://"',"","full")}
				${value("description","简介","textarea","","","full")}
			</section>`;
		side = itemPreview() + value("cover","封面地址","text",'placeholder="/assets/anime/cover.webp"');
	} else if (current === "friends") {
		content = `<section class="field-group">
			${value("title","昵称","text","required")}
			${tags}
			${value("siteurl","站点地址","url",'required placeholder="https://"',"","full")}
			${value("imgurl","头像地址","text",'placeholder="/images/avatar.webp"',"","full")}
			${value("desc","简介","textarea",'placeholder="介绍一下这位朋友…"',"","full")}
		</section>`;
		side = itemPreview();
	} else {
		content = value("content","日记内容","textarea",'required placeholder="记下今天想说的话…"');
		side = `<h2>日记信息</h2>
			${value("date","日期与时间","text","required",new Date().toISOString())}
			<div class="pair">${value("location","地点")}${value("mood","心情")}</div>
			${tags}
			${value("images","图片地址","textarea",'placeholder="每行一张图片，也可以用逗号分隔"')}
			<p class="muted">日记的展示范围沿用博客设置。</p>`;
	}
	editor(index === null ? views[current][2] : "编辑" + views[current][0], itemLayout(content, side), async fields => {
		await api("saveItem", { index, kind: current, version: loaded.version, data: fields });
	});
	if (current === "diary") {
		currentForm.elements.images.value = (data.images ?? []).join("\n");
	} else {
		const fields = currentForm.elements;
		const image = current === "anime" ? fields.cover : fields.imgurl;
		const update = () => {
			$("#sample-name").textContent = fields.title.value || (current === "anime" ? "番剧名称" : "站点昵称");
			$("#sample-desc").textContent = current === "anime"
				? [statuses[fields.status.value], (fields.progress.value || 0) + " / " + (Number(fields.totalEpisodes.value) || "待定") + " 集",
					Number(fields.rating.value) > 0 && fields.rating.value + " 分"].filter(Boolean).join(" · ")
				: fields.desc.value || fields.siteurl.value;
		};
		image.onchange = () => showImage($("#sample-image"), image.value.trim());
		image.onchange();
		currentForm.addEventListener("input", update);
		update();
	}
}

function itemPreview() {
	return `<div class="sample">
		<div class="sample-art">${icon(views[current][1])}<img id="sample-image" alt="" hidden></div>
		<div><h2 id="sample-name"></h2><p id="sample-desc" class="muted"></p></div>
	</div>`;
}

setupNavigation();
window.addEventListener("beforeunload", event => {
	if (dirty) { event.preventDefault(); event.returnValue = true; }
});
window.addEventListener("keydown", event => {
	if (event.defaultPrevented || event.isComposing) return;
	if (event.key === "Escape") {
		if (document.body.classList.contains("menu-open")) closeNavigation();
		else if (narrow.matches && $("#post-options:not([hidden])")) $("#hide-settings").click();
	} else if (event.key === "/" && !currentForm && !event.altKey && !event.ctrlKey && !event.metaKey &&
		!event.target.closest("input,textarea,select") && $(".search input") && !app.inert) {
		event.preventDefault();
		$(".search input").focus();
	} else if (save && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
		event.preventDefault();
		if (!app.inert) save();
	}
});
void run(() => navigate("posts"));
