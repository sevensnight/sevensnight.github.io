import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import anime from "../src/data/anime.ts";

const page = await readFile(new URL("../src/pages/anime.astro", import.meta.url), "utf8");
const [, filterScript] = page.match(/<script is:inline>([\s\S]*?)<\/script>/);
const statuses = anime.map((item) => item.status);

// Drive the page's actual inline script, keeping frames and timers pending until flush.
function setup({ empty = false, late = false } = {}) {
	const pending = new Set();
	function schedule(fn) {
		pending.add(fn);
		return fn;
	}
	function element(status) {
		const classes = new Set();
		return {
			status, style: {}, nodeType: 1,
			classList: {
				add: (name) => classes.add(name),
				remove: (name) => classes.delete(name),
				contains: (name) => classes.has(name),
			},
			getAttribute: () => status,
			hasAttribute: () => true,
			getBoundingClientRect: () => ({ left: 0, top: 0 }),
			addEventListener(type, fn) { this[type] = fn; },
		};
	}
	function fragment(children = []) {
		return {
			children, dataset: {},
			get firstChild() { return children[0]; },
			get firstElementChild() { return children[0]; },
			querySelectorAll: () => [],
			appendChild(node) {
				if (node.children) children.push(...node.children.splice(0));
				else {
					assert.equal(node, lazy.children.shift());
					children.push(node);
				}
			},
		};
	}
	const list = fragment(statuses.slice(0, 24).map(element));
	const lazy = fragment(statuses.slice(24).map(element));
	const nodes = {
		"anime-list-container": list,
		"anime-lazy-store": { content: lazy },
		"infinite-scroll-sentinel": element(),
	};
	const tags = ["all", "watching", "planned", "completed"].map(element);
	tags[0].classList.add("anime-active");
	const document = Object.assign(new EventTarget(), {
		readyState: late ? "complete" : "loading",
		querySelectorAll: () => tags,
		getElementById: (id) => empty ? null : nodes[id],
		createDocumentFragment: fragment,
	});
	let intersect;
	runInNewContext(filterScript, {
		window: {}, document,
		setTimeout: schedule, clearTimeout: (fn) => pending.delete(fn),
		requestAnimationFrame: schedule,
		IntersectionObserver: class {
			constructor(fn) { intersect = () => fn([{ isIntersecting: true }]); }
			observe() {}
			disconnect() {}
		},
	});
	if (!late) document.dispatchEvent(new Event("DOMContentLoaded"));
	return {
		intersect,
		click: (status) => tags.find((tag) => tag.status === status).click?.(),
		flush() {
			for (const fn of pending) {
				pending.delete(fn);
				fn();
			}
			return list.children.filter(({ classList }) =>
				!classList.contains("anime-hidden") && !classList.contains("anime-fade-out"),
			).map((item) => item.status);
		},
	};
}

it("keeps local cover paths valid", async () => {
	for (const { cover } of anime) {
		if (cover.startsWith("/assets/")) await access(new URL(`../public${cover}`, import.meta.url));
	}
});

it("honors the last click before a previous fade finishes", () => {
	const view = setup();
	view.click("watching");
	view.click("all");
	assert.deepEqual(view.flush(), statuses);
});

it("filters cards that just entered the lazy loading boundary", () => {
	const view = setup();
	view.intersect();
	view.click("planned");
	assert.deepEqual(view.flush(), statuses.filter((s) => s === "planned"));
});

it("ignores filter clicks when no list was rendered", () => {
	setup({ empty: true }).click("watching");
});

it("binds when the script runs after DOMContentLoaded", () => {
	const view = setup({ late: true });
	view.click("completed");
	assert.deepEqual(view.flush(), statuses.filter((s) => s === "completed"));
});

it("restores all cards in order after switching categories", () => {
	const view = setup();
	for (const status of ["watching", "planned", "completed", "all"]) {
		view.click(status);
		assert.deepEqual(view.flush(), statuses.filter((s) => status === "all" || s === status));
	}
});
