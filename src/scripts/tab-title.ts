const away = "╭(°A°`)╮ 你去哪了？！";
const welcome = "(ฅ≧ω≦*ฅ) 你肥来啦！";

/** Swup 会保留同一个 document，因此每次离开都要记住当前页面的标题。 */
export function initTabTitle(doc: Document) {
	let original: string | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function reset() {
		clearTimeout(timer);
		if (original !== undefined && (doc.title === away || doc.title === welcome)) {
			doc.title = original;
		}
		original = undefined;
	}

	doc.addEventListener("swup:visit:start", reset);
	doc.addEventListener("visibilitychange", () => {
		if (doc.hidden) {
			reset();
			original = doc.title;
			doc.title = away;
		} else if (original !== undefined && doc.title === away) {
			doc.title = welcome;
			timer = setTimeout(reset, 2000);
		}
	});
}
