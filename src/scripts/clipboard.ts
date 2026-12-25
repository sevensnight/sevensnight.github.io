const timers = new WeakMap<HTMLButtonElement, number>();

export async function copyText(button: HTMLButtonElement, text: string) {
	let ok = false;
	try {
		await navigator.clipboard.writeText(text);
		ok = true;
	} catch {
		// Manual fallback also works in a non-secure local preview.
		window.prompt("浏览器未允许自动复制，请手动复制", text);
	}
	if (!ok) return false;
	clearTimeout(timers.get(button));
	button.classList.add("success");
	button.dataset.copied = "已复制";
	timers.set(
		button,
		window.setTimeout(() => {
			button.classList.remove("success");
			delete button.dataset.copied;
		}, 1400),
	);
	return true;
}
