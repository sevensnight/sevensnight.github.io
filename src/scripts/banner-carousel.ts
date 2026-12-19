import { bannerMedia, getCarouselMode, observeCarousel } from "./motion";

function initCarousel(container: HTMLElement) {
	const wrapper = container.parentElement!;
	const interval = Number(container.dataset.carouselInterval);
	const duration = Number(container.dataset.fadeMs);
	const tablet = window.matchMedia("(min-width: 768px)");
	const desktop = window.matchMedia("(min-width: 1280px)");

	function createTrack(type: "mobile" | "desktop") {
		const slot = container.querySelector<HTMLElement>(`.banner-image-slot-${type}`);
		if (!slot) return;
		const initial = document.createElement("template");
		initial.innerHTML = slot.innerHTML;
		const frames = [
			initial,
			...container.querySelectorAll<HTMLTemplateElement>(`.banner-tpl-${type}`),
		];
		return { type, slot, frames, index: 0 };
	}
	const mobileTrack = createTrack("mobile");
	const desktopTrack = createTrack("desktop");
	const currentTrack = () => tablet.matches ? desktopTrack : mobileTrack;

	// 移动端文章页没有横幅。SSR 首帧和 Swup 返回首页后都按相同断点选择图片。
	let home = document.getElementById("page-overlay-data")?.dataset.isHome === "true";
	function setMedia(slot: HTMLElement, type: "mobile" | "desktop") {
		const media = bannerMedia(type, home);
		for (const source of slot.querySelectorAll("source")) {
			if (source.media !== media) source.media = media;
		}
	}

	let visible = false;
	let reduced = false;
	let hovering = false;
	let touch: Touch | undefined;
	let timer: number | undefined;
	let loading = false;
	let fade: Animation | undefined;
	const canShow = () => visible && (home || desktop.matches);
	const canPlay = () => canShow() && !reduced && !hovering && !touch;

	// A moving backdrop under the frosted navigation bar can require a
	// new blur every frame. Sample once per layout, only in automatic mode.
	// Keep the carousel, cross-fade and manual gestures on slower devices.
	const pauseZoom = new Map<boolean, boolean>();
	let sample = 0;
	function adaptZoom(play: boolean) {
		cancelAnimationFrame(sample);
		const auto = getCarouselMode() === "auto";
		container.classList.toggle("banner-steady", auto && !!pauseZoom.get(home));
		if (!play || !auto || pauseZoom.has(home)) return;
		const start = performance.now() + 500;
		let previous = 0;
		let frames = 0;
		let slow = 0;
		const measure = (now: number) => {
			if (!canPlay() || document.hidden) return;
			if (now >= start && !document.documentElement.classList.contains("is-changing")) {
				if (previous) {
					if (now - previous > 24) slow++;
					frames++;
				}
				previous = now;
			}
			// The first frames may be smooth until the initial image decodes.
			// Stop after a sustained slowdown or the first carousel interval.
			if (frames === 30) {
				if (slow >= 8 || now - start >= Math.min(interval, 4000)) {
					pauseZoom.set(home, slow >= 8);
					container.classList.toggle("banner-steady", slow >= 8);
					return;
				}
				frames = slow = 0;
			}
			sample = requestAnimationFrame(measure);
		};
		sample = requestAnimationFrame(measure);
	}

	async function advance(step: number, manual = false) {
		const track = currentTrack();
		if (!canShow() || !track || track.frames.length < 2 || loading) return;
		loading = true;
		const { slot, frames } = track;
		track.index = (track.index + step + frames.length) % frames.length;

		const next = slot.cloneNode(false) as HTMLElement;
		next.classList.remove("banner-kb");
		next.style.opacity = "0";
		next.append(frames[track.index].content.cloneNode(true));
		setMedia(next, track.type);
		const image = next.querySelector("img")!;
		try {
			// 插入 picture 后浏览器才按视口选图。避免对尚未选中的占位图调用 decode。
			await new Promise<void>((resolve, reject) => {
				image.onload = () => resolve();
				image.onerror = reject;
				image.loading = "eager";
				slot.after(next);
			});
			await image.decode();
			if (!canShow() || (!manual && !canPlay()) || currentTrack() !== track) return;
			next.style.removeProperty("opacity");
			if (!reduced) {
				next.classList.add("banner-kb");
				fade = next.animate([{ opacity: 0 }, { opacity: 1 }], {
					duration: container.classList.contains("banner-steady") ? Math.min(duration, 420) : duration,
					easing: "ease-in-out",
				});
				await fade.finished;
			}
			slot.remove();
			track.slot = next;
		} catch (error) {
			console.warn("Banner image unavailable", error);
		} finally {
			image.onload = image.onerror = null;
			if (track.slot !== next) next.remove();
			fade = undefined;
			loading = false;
		}
	}

	function syncPlayback() {
		clearInterval(timer);
		const track = currentTrack();
		const play = canPlay() && !!track && track.frames.length > 1;
		adaptZoom(play);
		container.classList.toggle("banner-paused", !play);
		wrapper.classList.toggle("banner-offscreen", !canShow());
		if (reduced) fade?.finish();
		if (!play) return;
		track.slot.classList.add("banner-kb");
		timer = window.setInterval(() => advance(1), interval);
	}

	observeCarousel(container, (inView, reduce) => {
		visible = inView;
		reduced = reduce;
		syncPlayback();
	});
	document.addEventListener("swup:page:view", () => {
		home = document.getElementById("page-overlay-data")?.dataset.isHome === "true";
		for (const type of ["mobile", "desktop"] as const) {
			for (const slot of container.querySelectorAll<HTMLElement>(`.banner-image-slot-${type}`)) {
				setMedia(slot, type);
			}
		}
		syncPlayback();
	});
	tablet.addEventListener("change", syncPlayback);
	desktop.addEventListener("change", syncPlayback);
	wrapper.addEventListener("pointerenter", (event) => {
		if (event.pointerType !== "mouse") return;
		hovering = true;
		syncPlayback();
	});
	wrapper.addEventListener("pointerleave", () => {
		hovering = false;
		syncPlayback();
	});

	// 手动滑动在减少动态效果时仍然可用，此时直接切图。
	wrapper.addEventListener("touchstart", (event) => {
		touch = event.touches.length === 1 ? event.touches[0] : undefined;
		syncPlayback();
	}, { passive: true });
	wrapper.addEventListener("touchend", (event) => {
		if (!touch) return;
		const dx = touch.clientX - event.changedTouches[0].clientX;
		const dy = touch.clientY - event.changedTouches[0].clientY;
		if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
			void advance(dx > 0 ? 1 : -1, true);
		}
		touch = undefined;
		syncPlayback();
	}, { passive: true });
	wrapper.addEventListener("touchcancel", () => {
		touch = undefined;
		syncPlayback();
	}, { passive: true });
}

// 横幅在 Swup 替换范围外，模块只在首次访问时执行一次。
const carousel = document.getElementById("banner-carousel");
if (carousel) initCarousel(carousel);
