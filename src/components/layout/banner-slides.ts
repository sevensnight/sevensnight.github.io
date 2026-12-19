import { siteConfig } from "../../config";
import { bannerMedia } from "../../scripts/motion";
import type { BannerImages } from "../../utils/grid-layout-utils";
import { getImageFormats, getImageQuality } from "../../utils/image-utils";

// Generate the picture and head preload from the same responsive candidates.
// Later slides live in templates and can be displayed after navigating home.
export function getBannerSlides(images: BannerImages, home: boolean) {
	const quality = getImageQuality();
	const formats = getImageFormats();
	function slides(kind: keyof BannerImages) {
		const sources = images[kind];
		const mobile = kind === "mobile";
		return (Array.isArray(sources) ? sources : [sources])
			.filter(Boolean)
			.map((src, index) => ({
				src,
				media: bannerMedia(kind, home || index > 0),
				widths: mobile ? [640, 832, 1024, 1536] : [1024, 1536, 2048, 2560],
				sizes: "100vw",
				quality: mobile ? Math.round(quality * 0.9) : quality,
				formats,
			}));
	}
	const desktop = slides("desktop");
	const mobile = slides("mobile");
	const carousel =
		siteConfig.banner.carousel?.enable &&
		(desktop.length > 1 || mobile.length > 1);
	return { desktop, mobile, carousel };
}
