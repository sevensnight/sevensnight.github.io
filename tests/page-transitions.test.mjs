import assert from "node:assert/strict";
import { test } from "node:test";
import { proseClassSelector } from "../postcss.config.mjs";
import { updateFormulaOverflow } from "../src/scripts/formula-layout.ts";
import { activatePageScripts, mountOnPage } from "../src/scripts/page-scripts.ts";
import { alignLinkedHeading } from "../src/scripts/section-link.ts";
import {
	cancelThemeTransition,
	transitionTheme,
} from "../src/scripts/theme-optimizer.ts";
import { panelManager } from "../src/utils/panel-manager.ts";

test("Swup activates incoming scripts without running the surrounding layout again", (t) => {
	const previous = globalThis.document;
	t.after(() => { globalThis.document = previous; });
	const added = [];
	const script = {
		isConnected: true,
		attributes: [{ name: "type", value: "module" }],
		textContent: "setup()",
		replaceWith(node) { added.push([node.type, node.textContent]); },
	};
	const main = {
		querySelectorAll(selector) {
			assert.equal(selector, "script:not([data-swup-ignore-script])");
			return [script, { ...script, isConnected: false }];
		},
	};
	globalThis.document = {
		getElementById: id => id === "swup-container" ? main : null,
		createElement: () => ({ setAttribute(name, value) { this[name] = value; } }),
	};
	activatePageScripts();
	assert.deepEqual(added, [["module", "setup()"]]);
});

test("repeated inline entries and cached visits share a single active component", (t) => {
	const previous = globalThis.document;
	t.after(() => { globalThis.document = previous; });
	let present = true;
	const doc = new EventTarget();
	doc.querySelector = () => present;
	globalThis.document = doc;
	let calls = 0;
	const install = () => mountOnPage("#test-list", signal => {
		doc.addEventListener("layoutChange", () => calls++, { signal });
	});
	const fire = name => doc.dispatchEvent(new Event(name));
	install();
	install();
	fire("astro:page-load");
	fire("layoutChange");
	assert.equal(calls, 1);
	fire("astro:before-swap");
	present = false;
	fire("astro:page-load");
	fire("layoutChange");
	assert.equal(calls, 1);
	present = true;
	fire("astro:page-load");
	install();
	fire("layoutChange");
	assert.equal(calls, 2);
});

test("normalize only the typography plugin's class word selector", () => {
	for (const quote of ['"', "'", ""]) {
		const token = `[class~=${quote}not-prose${quote}]`;
		const rule = {
			selector: `.prose :where(p):not(:where(${token},${token} *))`,
		};
		proseClassSelector.Rule(rule);
		assert.equal(
			rule.selector,
			".prose :where(p):not(:where(.not-prose,.not-prose *))",
		);
	}
	for (const selector of [
		'[class="not-prose"]',
		'[class~="custom-not-prose"]',
		".not-prose",
		"[data-tag=not-prose]",
	]) {
		const rule = { selector };
		proseClassSelector.Rule(rule);
		assert.equal(rule.selector, selector);
	}
});

test("measure each display once before adding any horizontal-scroll hints", () => {
	const order = [];
	function display(name, width) {
		return {
			closest() {
				return this;
			},
			get scrollWidth() {
				order.push(name);
				return width;
			},
			clientWidth: 300,
			classList: { toggle: (key, value) => order.push([name, key, value]) },
		};
	}
	const wide = display("wide", 316);
	const normal = display("normal", 304);
	updateFormulaOverflow([wide, { closest: () => wide }, normal]);
	assert.deepEqual(order, [
		"wide",
		"normal",
		["wide", "formula-scroll", true],
		["normal", "formula-scroll", false],
	]);
});

test("rapid panel changes keep one interactive panel with consistent ARIA state", async (t) => {
	function panel() {
		const classes = new Set(["float-panel-closed"]);
		return {
			inert: true,
			expanded: "false",
			classList: {
				contains: (name) => classes.has(name),
				toggle: (name, value) =>
					value ? classes.add(name) : classes.delete(name),
			},
			setAttribute(key, value) {
				assert.equal(key, "aria-expanded");
				this.expanded = value;
			},
		};
	}
	const toc = panel();
	const wallpaper = panel();
	const panels = { "mobile-toc-panel": toc, "wallpaper-mode-panel": wallpaper };
	globalThis.document = {
		getElementById: (id) => panels[id],
		querySelector: (selector) => panels[selector.split('"')[1]],
	};
	t.after(() => {
		delete globalThis.document;
	});
	const state = (item) => [
		item.inert,
		item.expanded,
		item.classList.contains("float-panel-closed"),
	];
	const open = [false, "true", false];
	const closed = [true, "false", true];
	await Promise.all(
		Array.from({ length: 3 }, () =>
			panelManager.togglePanel("mobile-toc-panel"),
		),
	);
	assert.deepEqual(state(toc), open);
	await panelManager.togglePanel("wallpaper-mode-panel");
	assert.deepEqual(state(toc), closed);
	assert.deepEqual(state(wallpaper), open);
	await panelManager.closeAllPanelsExcept();
	assert.deepEqual(state(wallpaper), closed);
});

function mockBrowser(t, reduced = false) {
	const dataset = {};
	const transitions = [];
	const frames = new Map();
	let id = 0;
	globalThis.requestAnimationFrame = (run) => {
		frames.set(++id, run);
		return id;
	};
	globalThis.cancelAnimationFrame = (frame) => frames.delete(frame);
	globalThis.window = { matchMedia: () => ({ matches: reduced }) };
	globalThis.document = {
		documentElement: { dataset },
		startViewTransition(update) {
			const ready = Promise.withResolvers();
			const finished = Promise.withResolvers();
			const transition = {
				update,
				ready: ready.promise,
				finished: finished.promise,
				skipTransition: () => ready.reject(new Error("Interrupted")),
				finish() {
					ready.resolve();
					finished.resolve();
				},
			};
			transitions.push(transition);
			return transition;
		},
	};
	t.after(() => {
		cancelThemeTransition();
		for (const name of [
			"window",
			"document",
			"requestAnimationFrame",
			"cancelAnimationFrame",
		])
			delete globalThis[name];
	});
	return { dataset, transitions, frames };
}

function mockHeadingJump(t) {
	const { frames } = mockBrowser(t);
	const fonts = Promise.withResolvers();
	globalThis.document = Object.assign(new EventTarget(), {
		fonts: Object.assign(new EventTarget(), { ready: fonts.promise }),
		documentElement: { classList: { contains: () => false } },
	});
	globalThis.window = Object.assign(new EventTarget(), { scrollY: 0, setTimeout: () => 1 });
	globalThis.getComputedStyle = () => ({ scrollMarginTop: "86px" });
	let change;
	globalThis.ResizeObserver = class {
		constructor(callback) { change = callback; }
		observe() {}
		disconnect() { change = undefined; }
	};
	t.after(() => { delete globalThis.getComputedStyle; delete globalThis.ResizeObserver; });
	const corrections = [];
	const target = {
		isConnected: true,
		matches: () => true,
		getBoundingClientRect: () => ({ top: -32 }),
		scrollIntoView: (options) => corrections.push(options),
	};
	const reader = new AbortController();
	const body = Object.assign(new EventTarget(), {
		isConnected: true,
		closest: () => null,
		contains: el => el === target,
	});
	const start = () =>
		alignLinkedHeading(
			body,
			reader.signal,
			target,
		);
	const tick = (y) => {
		window.scrollY = y;
		const [id, run] = frames.entries().next().value;
		frames.delete(id);
		return run();
	};
	return { start, tick, reader, frames, fonts, corrections, resize: () => change?.() };
}

test("a heading shifted by a delayed font is corrected once after smooth scrolling", async (t) => {
	const { start, tick, frames, fonts, corrections, resize } = mockHeadingJump(t);
	start();
	tick(0);
	fonts.resolve();
	await fonts.promise;
	for (const y of [100, 400, 400, 500, 500, 500]) tick(y);
	assert.equal(corrections.length, 0);
	tick(500);
	assert.deepEqual(corrections, [{ block: "start", behavior: "instant" }]);
	assert.equal(frames.size, 0);
	// Images or equations settling later cause at most one recheck per frame.
	resize();
	resize();
	assert.equal(frames.size, 1);
	tick(500);
	assert.equal(corrections.length, 2);
	window.dispatchEvent(new Event("wheel"));
	resize();
	assert.equal(frames.size, 0);
});

test("reader input or navigation cancels a pending heading correction", async (t) => {
	const { start, tick, reader, frames, fonts, corrections } =
		mockHeadingJump(t);
	start();
	const pending = tick(0);
	window.dispatchEvent(new Event("wheel"));
	fonts.resolve();
	await pending;
	assert.equal(frames.size, 0);
	for (const event of ["touchstart", "keydown", "pointerdown", "popstate"]) {
		start();
		await tick(100);
		window.dispatchEvent(new Event(event));
		assert.equal(frames.size, 0);
	}
	start();
	await tick(150);
	reader.abort();
	assert.equal(frames.size, 0);
	assert.equal(corrections.length, 0);
});

test("a delayed snapshot cannot override a later theme or end its animation", async (t) => {
	const { dataset, transitions } = mockBrowser(t);
	const updates = [];
	transitionTheme(() => updates.push("old"));
	transitionTheme(() => updates.push("latest"));
	const [old, current] = transitions;
	// The old view can be captured without changing any document styles.
	assert.equal(dataset.themeSwitch, undefined);
	current.update();
	old.update();
	old.finish();
	await old.finished;
	assert.equal(dataset.themeSwitch, "snapshot");
	current.finish();
	await current.finished;
	assert.deepEqual(updates, ["latest"]);
	assert.equal(dataset.themeSwitch, undefined);
});

test("switching back before the snapshot cancels the pending update", async (t) => {
	const { transitions, dataset } = mockBrowser(t);
	transitionTheme(() => assert.fail("stale update"));
	cancelThemeTransition();
	transitions[0].update();
	transitions[0].finish();
	await transitions[0].finished;
	assert.equal(dataset.themeSwitch, undefined);
});

test("posts repaint immediately and an interrupted fade cannot clear a newer switch", (t) => {
	const { dataset, frames, transitions } = mockBrowser(t);
	dataset.layoutVariant = "post";
	const updates = [];
	transitionTheme(() => updates.push(dataset.themeSwitch));
	const first = [...frames.values()][0];
	transitionTheme(() => updates.push(dataset.themeSwitch));
	first();
	assert.equal(transitions.length, 0);
	assert.deepEqual(updates, ["fade", "fade"]);
	assert.equal(frames.size, 1);
	for (const run of frames.values()) run();
	assert.deepEqual(dataset, { layoutVariant: "post" });
});

test("a post opened during a snapshot uses the new layout and cancels the old callback", async (t) => {
	const { dataset, frames, transitions } = mockBrowser(t);
	transitionTheme(() => assert.fail("stale update"));
	dataset.layoutVariant = "post";
	transitionTheme(() => assert.equal(dataset.themeSwitch, "fade"));
	const [old] = transitions;
	old.update();
	old.finish();
	await old.finished;
	assert.equal(dataset.themeSwitch, "fade");
	cancelThemeTransition();
	assert.equal(frames.size, 0);
	assert.equal(dataset.themeSwitch, undefined);
});

test("a post respects reduced motion even when a snapshot API is available", (t) => {
	const { dataset, transitions, frames } = mockBrowser(t, true);
	dataset.layoutVariant = "post";
	transitionTheme(() => assert.equal(dataset.themeSwitch, "instant"));
	assert.equal(transitions.length, 0);
	for (const run of frames.values()) run();
	assert.equal(dataset.themeSwitch, undefined);
});

for (const mode of ["reduced motion", "unsupported", "unavailable"]) {
	test(`switches synchronously with ${mode} and clears the effect`, (t) => {
		const { transitions, dataset, frames } = mockBrowser(
			t,
			mode === "reduced motion",
		);
		if (mode === "unsupported") delete document.startViewTransition;
		if (mode === "unavailable")
			document.startViewTransition = () => {
				throw new Error("unavailable");
			};
		let changes = 0;
		transitionTheme(() => changes++);
		assert.equal(changes, 1);
		assert.equal(transitions.length, 0);
		assert.equal(dataset.themeSwitch, "instant");
		for (const run of frames.values()) run();
		assert.equal(dataset.themeSwitch, undefined);
	});
}
