import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";

const source = await readFile(
	new URL("../src/components/comment/Twikoo.astro", import.meta.url),
	"utf8",
);
const [, script] = source.match(/<script is:inline>([\s\S]*?)<\/script>/);

function setup() {
	const scripts = [];
	const styles = [];
	const calls = [];
	const window = Object.assign(new EventTarget(), { location: { pathname: "/" }, navigator: { onLine: true } });
	const elements = new Map();
	const context = {
		window,
		console: { error() {} },
		HTMLElement: class {},
		customElements: {
			get: (name) => elements.get(name),
			define(name, component) {
				assert.ok(!elements.has(name));
				elements.set(name, component);
			},
		},
		document: {
			head: {
				querySelectorAll: () => styles.slice(),
			},
			body: { appendChild: (node) => scripts.push(node) },
			createElement: () => ({
				setAttribute(name, value) {
					this[name] = value;
				},
				remove() {
					scripts.splice(scripts.indexOf(this), 1);
				},
			}),
		},
		IntersectionObserver: class {
			constructor(callback, options) {
				assert.equal(options.rootMargin, "200px");
				this.trigger = () => callback([{ isIntersecting: true }]);
			}
			observe(element) {
				element.show = this.trigger;
			}
			disconnect() {
				this.disconnected = true;
			}
		},
	};
	return {
		window,
		scripts,
		styles,
		calls,
		visit(pathname) {
			window.location.pathname = pathname;
			runInNewContext(script, context);
			const Widget = elements.get("mizuki-twikoo");
			const widget = new Widget();
			widget.dataset = {
				config: JSON.stringify({ envId: "demo", path: "/posts/id" }),
			};
			widget.target = {};
			widget.offline = { hidden:true };
			widget.querySelector = selector => selector === "[data-offline]" ? widget.offline : widget.target;
			widget.isConnected = true;
			widget.connectedCallback();
			widget.leave = () => {
				widget.isConnected = false;
				widget.disconnectedCallback();
			};
			return widget;
		},
		async finishLoading() {
			window.twikoo = { init: (config) => calls.push(config) };
			scripts[0].onload();
			await setImmediate();
		},
	};
}

it("ignores stale observer callbacks after leaving an unseen comment area", () => {
	const app = setup();
	const page = app.visit("/article/");
	const observer = page.observer;
	assert.equal(app.scripts.length, 0);
	page.leave();
	assert.ok(observer.disconnected);
	page.show();
	assert.equal(app.scripts.length, 0);
});

it("retains Twikoo styles across Swup head replacement without moving site styles", async () => {
	const app = setup();
	const earlier = { textContent: ".el-button { color: red }" };
	app.styles.push(earlier);
	const first = app.visit("/MT19937/");
	first.show();
	const injected = [".tk-avatar", ".el-textarea", ".twikoo"].map((selector) => ({
		textContent: selector + " { display: block }",
		setAttribute(name, value) { this[name] = value; },
	}));
	app.styles.push(...injected, { textContent: ".page-title {}" });
	await app.finishLoading();
	assert.deepEqual(app.scripts.slice(1), injected);
	assert.ok(injected.every((style) => style["data-twikoo-style"] === ""));
	app.styles.length = 0;
	first.leave();
	app.visit("/other/").show();
	await setImmediate();
	assert.equal(app.scripts.length, 4);
	assert.equal(app.calls.length, 2);
});

it("shares a lazy request across Swup visits and mounts only the current page", async () => {
	const app = setup();
	const old = app.visit("/old/");
	old.show();
	old.leave();
	const current = app.visit("/%E6%96%87-Title/");
	current.show();
	current.show();
	assert.equal(app.scripts.length, 1);
	assert.equal(app.scripts[0]["data-swup-ignore-script"], "");
	assert.equal(app.calls.length, 0);
	await app.finishLoading();
	assert.equal(app.calls.length, 1);
	assert.equal(app.calls[0].el, current.target);
	assert.equal(app.calls[0].envId, "demo");
	assert.equal(app.calls[0].path, "/%E6%96%87-Title");
	current.leave();
	app.visit("/").show();
	await setImmediate();
	assert.equal(app.scripts.length, 1);
	assert.equal(app.calls[1].path, "/");
});

it("retries after a failed script load on the next page", async () => {
	const app = setup();
	const old = app.visit("/old/");
	old.show();
	app.scripts[0].onerror();
	await setImmediate();
	assert.equal(app.scripts.length, 0);
	old.leave();
	app.visit("/about/").show();
	await app.finishLoading();
	assert.equal(app.calls[0].path, "/about");
});

it("defers offline comments and retries only on the active page", async () => {
	const app = setup();
	app.window.navigator.onLine = false;
	const old = app.visit("/first/");
	old.show();
	assert.equal(old.offline.hidden, false);
	old.leave();
	const current = app.visit("/second/");
	current.show();
	assert.equal(app.scripts.length, 0);
	app.window.navigator.onLine = true;
	app.window.dispatchEvent(new Event("online"));
	assert.equal(current.offline.hidden, true);
	assert.equal(old.offline.hidden, false);
	assert.equal(app.scripts.length, 1);
	await app.finishLoading();
	assert.equal(app.calls.length, 1);
	assert.equal(app.calls[0].path, "/second");
});
