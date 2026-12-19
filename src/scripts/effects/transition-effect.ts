/**
 * 过渡效果控制器
 * 管理页面过渡动画的配置和行为
 */

import { TRANSITION_CONFIG, type TransitionConfig } from "../core/swup-config";

export class TransitionEffect {
	private config: Partial<TransitionConfig>;
	private root: HTMLElement;

	constructor(config?: Partial<TransitionConfig>) {
		this.config = { ...config };
		this.root = document.documentElement;
	}

	/**
	 * 应用过渡配置到 CSS 变量
	 */
	applyConfig(): void {
		const { duration, easing, easingOut, translateDistance, staggerDelay } =
			this.config;

		// Let responsive and reduced-motion CSS supply defaults. Writing
		// desktop values inline would override the mobile rules on every page.
		const set = (key: string, value?: string) => {
			const property = `--transition-${key}`;
			if (value === undefined) this.root.style.removeProperty(property);
			else this.root.style.setProperty(property, value);
		};
		set("duration", duration === undefined ? undefined : `${duration}ms`);
		set("easing", easing);
		set("easing-out", easingOut);
		set("translate", translateDistance);
		set("stagger", staggerDelay === undefined ? undefined : `${staggerDelay}ms`);
	}

	/**
	 * 重置为默认配置
	 */
	reset(): void {
		this.config = {};
		this.applyConfig();
	}

	/**
	 * 动态调整动画时长
	 */
	setDuration(duration: number): void {
		this.config.duration = duration;
		this.root.style.setProperty("--transition-duration", `${duration}ms`);
	}

	/**
	 * 动态调整位移距离
	 */
	setTranslateDistance(distance: string): void {
		this.config.translateDistance = distance;
		this.root.style.setProperty("--transition-translate", distance);
	}

	/**
	 * 获取当前配置
	 */
	getConfig(): TransitionConfig {
		return { ...TRANSITION_CONFIG, ...this.config };
	}

	/**
	 * 销毁实例
	 */
	destroy(): void {
		this.reset();
	}
}

let transitionEffectInstance: TransitionEffect | null = null;

export function getTransitionEffect(
	config?: Partial<TransitionConfig>,
): TransitionEffect {
	if (!transitionEffectInstance) {
		transitionEffectInstance = new TransitionEffect(config);
	}
	return transitionEffectInstance;
}

export function destroyTransitionEffect(): void {
	if (transitionEffectInstance) {
		transitionEffectInstance.destroy();
		transitionEffectInstance = null;
	}
}
