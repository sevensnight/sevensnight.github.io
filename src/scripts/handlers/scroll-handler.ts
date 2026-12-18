/**
 * 滚动处理器
 * 管理页面滚动相关的功能，包括自定义滚动条和滚动监听
 */

import katexStyles from "../../styles/katex.css?url";

/**
 * 滚动处理器类
 * 负责自定义滚动条初始化和滚动事件管理
 */
export class ScrollHandler {
	/**
	 * 初始化自定义滚动条
	 * 为 KaTeX 公式添加水平滚动支持
	 */
	initCustomScrollbar(): void {
		const katexElements = document.querySelectorAll(
			".katex-display:not([data-scrollbar-initialized])",
		) as NodeListOf<HTMLElement>;

		katexElements.forEach((element) => {
			if (!element.parentNode) {
				return;
			}

			const container = document.createElement("div");
			container.className = "katex-display-container";
			element.parentNode.insertBefore(container, element);
			container.appendChild(element);

			element.setAttribute("data-scrollbar-initialized", "true");
		});
	}

	/**
	 * Markdown 已在构建时输出样式。其他组件动态插入的公式按需补上样式。
	 */
	checkKatex(): void {
		if (document.querySelector("link[data-katex]") || !document.querySelector(".katex")) {
			return;
		}
		const link = document.createElement("link");
		link.rel = "stylesheet";
		link.href = katexStyles;
		link.dataset.katex = "";
		document.head.append(link);
	}

	/**
	 * 节流函数
	 * 限制函数调用频率
	 */
	static throttle<T extends (...args: any[]) => any>(
		func: T,
		limit: number,
	): (...args: Parameters<T>) => void {
		let inThrottle = false;
		return function (this: any, ...args: Parameters<T>) {
			if (!inThrottle) {
				func.apply(this, args);
				inThrottle = true;
				setTimeout(() => (inThrottle = false), limit);
			}
		};
	}
}

// 创建全局实例
let globalScrollHandler: ScrollHandler | null = null;

/**
 * 获取全局滚动处理器实例
 */
export function getScrollHandler(): ScrollHandler {
	if (!globalScrollHandler) {
		globalScrollHandler = new ScrollHandler();
	}
	return globalScrollHandler;
}

/**
 * 初始化自定义滚动条（便捷函数）
 */
export function initCustomScrollbar(): void {
	const handler = getScrollHandler();
	handler.initCustomScrollbar();
}

/**
 * 检查 KaTeX（便捷函数）
 */
export function checkKatex(): void {
	const handler = getScrollHandler();
	handler.checkKatex();
}
