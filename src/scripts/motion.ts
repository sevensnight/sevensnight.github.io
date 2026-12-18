/** 小屏非首页即使渲染了持久化横幅，也不下载隐藏图片。 */
export function bannerMedia(type: "mobile" | "desktop", home: boolean) {
	if (type === "mobile") return home ? "(max-width: 767px)" : "not all";
	return home ? "(min-width: 768px)" : "(min-width: 1280px)";
}

/** 在页面、组件均可见时才运行动画。动态响应系统「减少动态效果」设置。 */
export function observeMotion(
	element: HTMLElement,
	update: (visible: boolean, reduced: boolean) => void,
) {
	const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
	let inView = false;
	const notify = () => update(inView && !document.hidden, motion.matches);
	const observer = new IntersectionObserver(([entry]) => {
		inView = entry.isIntersecting && entry.intersectionRatio > 0;
		notify();
	}, { threshold: [0, 0.001] });
	observer.observe(element);
	document.addEventListener("visibilitychange", notify);
	motion.addEventListener("change", notify);
	return () => {
		observer.disconnect();
		document.removeEventListener("visibilitychange", notify);
		motion.removeEventListener("change", notify);
	};
}
