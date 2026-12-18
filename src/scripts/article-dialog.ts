// A document-wide :has() on <html> forces a full restyle on unrelated DOM
// changes in some Chromium versions, including each banner crossfade.
export function showArticleDialog(dialog: HTMLDialogElement) {
	dialog.showModal();
	const root = document.documentElement;
	root.setAttribute("data-article-modal", "");
	dialog.addEventListener(
		"close",
		() => {
			// A menu can hand off directly to the full-screen viewer.
			if (!document.querySelector("dialog.article-dialog[open]")) {
				root.removeAttribute("data-article-modal");
			}
		},
		{ once: true },
	);
}
