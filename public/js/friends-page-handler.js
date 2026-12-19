// The cards are rendered before this script on direct loads and Swup visits.
// Keep all references on this page's controls so leaving it releases the list.
(() => {
	const grid = document.getElementById("friends-grid");
	const input = document.getElementById("friend-search");
	const empty = document.getElementById("no-results");
	if (!grid || !input || !empty || grid.dataset.friendsReady) return;
	grid.dataset.friendsReady = "true";

	const filters = document.querySelectorAll(".filter-tag");
	const cards = Array.from(grid.querySelectorAll(".friend-card"), (element) => ({
		element,
		title: (element.dataset.title || "").toLowerCase(),
		description: (element.dataset.desc || "").toLowerCase(),
		tags: (element.dataset.tags || "").split(","),
	}));
	let tag = "all";

	function filterCards() {
		const query = input.value.toLowerCase();
		let count = 0;
		for (const card of cards) {
			const show = (tag === "all" || card.tags.includes(tag)) &&
				(card.title.includes(query) || card.description.includes(query));
			card.element.style.display = show ? "" : "none";
			if (show) count++;
		}
		empty.classList.toggle("hidden", count > 0);
		grid.classList.toggle("hidden", count === 0);
	}

	input.addEventListener("input", filterCards);
	for (const button of filters) {
		button.addEventListener("click", () => {
			for (const other of filters) other.classList.toggle("active", other === button);
			tag = button.dataset.tag || "all";
			filterCards();
		});
	}

	const copied = document.getElementById("friends-copy-success-text")?.textContent.trim() || "已复制";
	for (const button of grid.querySelectorAll(".copy-link-btn")) {
		const original = [...button.childNodes];
		let reset;
		button.addEventListener("click", async () => {
			if (!button.dataset.url || !navigator.clipboard?.writeText) return;
			try {
				await navigator.clipboard.writeText(button.dataset.url);
				if (!button.isConnected) return;
				clearTimeout(reset);
				button.innerHTML =
					'<div class="flex items-center gap-1"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg><span class="text-xs"></span></div>';
				button.querySelector("span").textContent = copied;
				button.classList.add("text-green-500");
				reset = setTimeout(() => {
					button.replaceChildren(...original);
					button.classList.remove("text-green-500");
				}, 2000);
			} catch (error) {
				console.error("复制友链失败", error);
			}
		});
	}
})();
