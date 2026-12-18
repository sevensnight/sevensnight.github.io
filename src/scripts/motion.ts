/** 小屏非首页即使渲染了持久化横幅，也不下载隐藏图片。 */
export function bannerMedia(type: "mobile" | "desktop", home: boolean) {
	if (type === "mobile") return home ? "(max-width: 767px)" : "not all";
	return home ? "(min-width: 768px)" : "(min-width: 1280px)";
}

/** 在页面、组件均可见时才运行动画。动态响应系统「减少动态效果」设置。 */
export function observeMotion(
	element: HTMLElement,
	update: (visible: boolean, reduced: boolean) => void,
	minimumRatio = 0.001,
) {
	const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
	let inView = false;
	const notify = () => update(inView && !document.hidden, motion.matches);
	const observer = new IntersectionObserver(
		([entry]) => {
			inView = entry.isIntersecting && entry.intersectionRatio >= minimumRatio;
			notify();
		},
		{ threshold: minimumRatio },
	);
	observer.observe(element);
	document.addEventListener("visibilitychange", notify);
	motion.addEventListener("change", notify);
	return () => {
		observer.disconnect();
		document.removeEventListener("visibilitychange", notify);
		motion.removeEventListener("change", notify);
	};
}

export type CarouselMode = "auto" | "on" | "off";
type Connection = EventTarget & { saveData?: boolean; effectiveType?: string };
const preferenceKey = "carouselMode";
const changed = "carousel-mode-change";
let temporary: CarouselMode | undefined;

function network() {
	return (navigator as Navigator & { connection?: Connection }).connection;
}

export function dataSaver(
	connection = network(),
	reducedData = window.matchMedia("(prefers-reduced-data: reduce)").matches,
) {
	return (
		reducedData ||
		!!connection?.saveData ||
		["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "")
	);
}

export function getCarouselMode(): CarouselMode {
	try {
		const value = localStorage.getItem(preferenceKey);
		if (value === "on" || value === "off") return value;
		if (!value) {
			const legacy = localStorage.getItem("bannerCarouselEnabled");
			if (legacy === "true") return "on";
			if (legacy === "false") return "off";
		}
	} catch {
		return temporary ?? "auto";
	}
	return "auto";
}

export function setCarouselMode(mode: CarouselMode) {
	temporary = mode;
	try {
		localStorage.setItem(preferenceKey, mode);
		if (mode === "auto") localStorage.removeItem("bannerCarouselEnabled");
		else localStorage.setItem("bannerCarouselEnabled", String(mode === "on"));
	} catch {
		// Browsers can disable storage. Still apply the preference to this tab.
	}
	window.dispatchEvent(new CustomEvent(changed, { detail: mode }));
}

export function watchCarouselMode(update: (mode: CarouselMode) => void) {
	const local = (event: Event) =>
		update((event as CustomEvent<CarouselMode>).detail);
	const sync = (event: StorageEvent) => {
		if (!event.key || event.key === preferenceKey) update(getCarouselMode());
	};
	window.addEventListener(changed, local);
	window.addEventListener("storage", sync);
	update(getCarouselMode());
	return () => {
		window.removeEventListener(changed, local);
		window.removeEventListener("storage", sync);
	};
}

// Respect OS motion preferences even if the visitor opts into loading images.
export function observeCarousel(
	element: HTMLElement,
	update: (visible: boolean, paused: boolean) => void,
) {
	let inView = false;
	let reduced = false;
	let mode: CarouselMode = "auto";
	const connection = network();
	const data = window.matchMedia("(prefers-reduced-data: reduce)");
	function notify() {
		update(
			inView,
			reduced ||
				mode === "off" ||
				(mode === "auto" && dataSaver(connection, data.matches)),
		);
	}
	const unwatch = watchCarouselMode((next) => {
		mode = next;
		notify();
	});
	const stop = observeMotion(element, (visible, reduce) => {
		inView = visible;
		reduced = reduce;
		notify();
	});
	connection?.addEventListener?.("change", notify);
	data.addEventListener("change", notify);
	return () => {
		stop();
		unwatch();
		connection?.removeEventListener?.("change", notify);
		data.removeEventListener("change", notify);
	};
}
