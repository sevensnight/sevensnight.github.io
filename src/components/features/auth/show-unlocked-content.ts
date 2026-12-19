type OptionalHooks = {
	hljs?: { highlightElement: (node: Element) => void };
	mobileTOCInit?: () => void;
	Fancybox?: { unbind: (selector: string) => void; bind: (selector: string, options: object) => void };
	renderMermaidDiagrams?: () => void;
};

// The encrypted markup is produced by our own Markdown or photo renderer.
export function showUnlockedContent(gate: HTMLElement, target: HTMLElement, html: string) {
	target.innerHTML = html;
	for (const old of target.querySelectorAll("script")) {
		const script = document.createElement("script");
		if (old.type) script.type = old.type;
		script.textContent = old.textContent;
		old.replaceWith(script);
	}
	gate.remove();
	target.style.display = "block";
	for (const id of ["share-component", "license-component"]) {
		document.getElementById(id)?.classList.remove("encrypted-hidden");
	}
	document.dispatchEvent(new CustomEvent("password:decrypted"));

	requestAnimationFrame(() => {
		if (!target.isConnected) return;
		const hooks = window as Window & OptionalHooks;
		if (hooks.hljs) {
			for (const block of target.querySelectorAll("pre code")) hooks.hljs.highlightElement(block);
		}
		const toc = document.querySelector<HTMLElement & {
			regenerateTOC?: () => void;
			init?: () => void;
		}>("table-of-contents");
		toc?.regenerateTOC?.();
		toc?.init?.();
		hooks.mobileTOCInit?.();
		hooks.Fancybox?.unbind("[data-fancybox]");
		hooks.Fancybox?.bind("[data-fancybox]", {});
		hooks.renderMermaidDiagrams?.();
		if (location.hash) {
			const id = location.hash.slice(1);
			document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
		}
		const refresh = () => {
			if (!target.isConnected) return;
			window.dispatchEvent(new Event("scroll"));
			window.dispatchEvent(new Event("resize"));
		};
		for (const img of target.querySelectorAll("img")) {
			if (!img.complete) img.addEventListener("load", refresh, { once: true });
		}
		refresh();
		void document.fonts.ready.then(refresh);
	});
}
