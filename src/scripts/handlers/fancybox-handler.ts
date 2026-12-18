/**
 * Fancybox 处理器
 * 管理图片灯箱的初始化和清理
 */

import fancyboxStyles from "../../styles/fancybox-custom.css?url";
import { hashTarget } from "../section-link";
import { dataSaver } from "../motion";
import {
	FANCYBOX_SELECTORS,
	type FancyboxConfig,
	getDefaultFancyboxConfig,
} from "../core/swup-config";
import { type FancyboxL10n, loadFancyboxL10n } from "../utils/fancybox-l10n";

// Fancybox 模块类型
type FancyboxType = typeof import("@fancyapps/ui").Fancybox;
const triggers = Object.values(FANCYBOX_SELECTORS).join(", ");

function loadStyles(): Promise<void> {
	return new Promise((resolve, reject) => {
		const link = document.createElement("link");
		link.rel = "stylesheet";
		link.href = fancyboxStyles;
		link.onload = () => resolve();
		link.onerror = () => {
			link.remove();
			reject(new Error("Fancybox 样式加载失败"));
		};
		// Swup 会替换 head 和 main。灯箱本身和加载后的样式一起保留在 body。
		document.body.append(link);
	});
}

/**
 * Fancybox 处理器类
 * 负责图片灯箱的按需加载和管理
 */
export class FancyboxHandler {
	private Fancybox: FancyboxType | null = null;
	private boundSelectors: string[] = [];
	private loading?: Promise<void>;
	private styles?: Promise<void>;
	private page?: AbortController;
	private l10n: FancyboxL10n | null = null;

	/**
	 * 初始化 Fancybox
	 * 按需加载 Fancybox 模块和样式
	 */
	async init(): Promise<void> {
		if (this.page || !document.querySelector(`${triggers}, #decrypted-content`)) {
			return;
		}
		this.page = new AbortController();
		const { signal } = this.page;
		if (this.Fancybox) {
			this.bindImageSelectors();
			return;
		}

		// 首次悬停只预热模块。绑定保留到点击时，避免与尚未完成的加载竞争。
		const prepare = () => {
			if (this.Fancybox) return Promise.resolve();
			this.loading ??= this.loadFancybox().finally(() => {
				this.loading = undefined;
			});
			return this.loading;
		};
		if (matchMedia("(hover: hover) and (pointer: fine)").matches) {
			let timer: number | undefined;
			const cancel = () => clearTimeout(timer);
			document.body.addEventListener("pointerover", (event) => {
				cancel();
				const target = event.target;
				if (this.Fancybox || !(target instanceof Element) || !target.closest(triggers)) return;
				timer = window.setTimeout(() => {
					if (!dataSaver() && target.matches(":hover")) void prepare().catch(() => {});
				}, 160);
			}, { signal });
			signal.addEventListener("abort", cancel, { once: true });
		}

		// 首次点击期间保留原始触发元素，避免重放点击引发两次导航。
		const activate = async (target?: HTMLElement, event?: MouseEvent) => {
			try {
				await prepare();
				if (signal.aborted) return;
				// 后续点击由 Fancybox 自己处理。
				this.page?.abort();
				this.bindImageSelectors();
				if (target?.isConnected) {
					this.Fancybox?.fromTriggerEl(target, { triggerEvent: event });
				}
			} catch (error) {
				console.error("[Fancybox] 加载失败", error);
				if (!signal.aborted && target?.isConnected) {
					const fallback = target.dataset.src || target.getAttribute("href") || target.getAttribute("src");
					if (fallback && /^https?:$/.test(new URL(fallback, location.href).protocol)) location.assign(fallback);
				}
			}
		};
		document.body.addEventListener("click", (event) => {
			if (
				event.defaultPrevented || event.button !== 0 ||
				event.ctrlKey || event.metaKey || event.shiftKey ||
				!(event.target instanceof Element)
			) return;
			const target = event.target.closest<HTMLElement>(triggers);
			if (!target) return;
			event.preventDefault();
			void activate(target, event);
		}, { signal });

		// 保留直接打开图集深链接的行为，文章标题锚点无需下载灯箱。
		if (location.hash && !hashTarget() &&
			document.querySelector("[data-fancybox], [data-slug]")) {
			await activate();
		}
	}

	/**
	 * 加载 Fancybox 模块和样式，并动态引入匹配的语言包
	 */
	private async loadFancybox(): Promise<void> {
		this.styles ??= loadStyles().catch((error) => {
			this.styles = undefined;
			throw error;
		});
		const [{ Fancybox }, l10n] = await Promise.all([
			import("@fancyapps/ui"),
			loadFancyboxL10n(),
			this.styles,
		]);
		this.Fancybox = Fancybox;
		this.l10n = l10n;
	}

	/**
	 * 绑定图片选择器
	 */
	private bindImageSelectors(): void {
		if (!this.Fancybox) {
			return;
		}

		const baseConfig = getDefaultFancyboxConfig();
		const commonConfig: FancyboxConfig = {
			...baseConfig,
			...(this.l10n ? { l10n: this.l10n } : {}),
		};

		// 绑定相册/文章图片
		this.Fancybox.bind(
			FANCYBOX_SELECTORS.albumImages,
			this.createAlbumImagesConfig(commonConfig),
		);
		this.boundSelectors.push(FANCYBOX_SELECTORS.albumImages);

		// 图片网格会使用各自的 data-fancybox 值分组，不能与整篇文章图片混合。
		this.Fancybox.bind(FANCYBOX_SELECTORS.imageGrids, commonConfig);
		this.boundSelectors.push(FANCYBOX_SELECTORS.imageGrids);

		// Fancybox 6 依次读取 data-src 和 href。
		this.Fancybox.bind(FANCYBOX_SELECTORS.albumLinks, commonConfig);
		this.boundSelectors.push(FANCYBOX_SELECTORS.albumLinks);

		// 绑定单独的 fancybox 图片
		this.Fancybox.bind(FANCYBOX_SELECTORS.singleFancybox, commonConfig);
		this.boundSelectors.push(FANCYBOX_SELECTORS.singleFancybox);
	}

	/**
	 * 创建相册/文章图片配置
	 * 保留默认 Carousel 插件配置，避免覆盖旋转工具栏
	 */
	private createAlbumImagesConfig(commonConfig: FancyboxConfig): FancyboxConfig {
		const carouselConfig = commonConfig.Carousel ?? {};
		const lazyloadConfig = carouselConfig.Lazyload;

		return {
			...commonConfig,
			groupAll: true,
			Carousel: {
				...carouselConfig,
				transition: "slide",
				...(this.l10n ? { l10n: this.l10n } : {}),
				Lazyload: {
					...(typeof lazyloadConfig === "object" ? lazyloadConfig : {}),
					preload: dataSaver() ? 0 : 2,
				},
			},
		};
	}

	/**
	 * 清理 Fancybox 绑定
	 * 在页面切换前调用
	 */
	cleanup(): void {
		this.page?.abort();
		this.page = undefined;
		if (!this.Fancybox) {
			return;
		}

		this.boundSelectors.forEach((selector) => {
			this.Fancybox?.unbind(selector);
		});
		this.boundSelectors = [];
	}

	/**
	 * 完全销毁 Fancybox
	 */
	destroy(): void {
		this.cleanup();
		this.Fancybox = null;
	}

	/**
	 * 获取初始化状态
	 */
	isInitialized(): boolean {
		return this.boundSelectors.length > 0;
	}

	/**
	 * 获取已绑定的选择器列表
	 */
	getBoundSelectors(): string[] {
		return [...this.boundSelectors];
	}
}

// 创建全局实例
let globalFancyboxHandler: FancyboxHandler | null = null;

/**
 * 获取全局 Fancybox 处理器实例
 */
export function getFancyboxHandler(): FancyboxHandler {
	if (!globalFancyboxHandler) {
		globalFancyboxHandler = new FancyboxHandler();
	}
	return globalFancyboxHandler;
}

/**
 * 初始化 Fancybox（便捷函数）
 */
export async function initFancybox(): Promise<void> {
	const handler = getFancyboxHandler();
	await handler.init();
}

/**
 * 清理 Fancybox（便捷函数）
 */
export function cleanupFancybox(): void {
	if (globalFancyboxHandler) {
		globalFancyboxHandler.cleanup();
	}
}
