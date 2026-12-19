/**
 * 统一的浮窗管理器
 * 确保同一时间只有一个浮窗处于打开状态，并提供统一的动画效果
 */

type PanelId =
	| "mobile-toc-panel"
	| "display-setting"
	| "nav-menu-panel"
	| "search-panel"
	| "wallpaper-mode-panel";

class PanelManager {
	private activePanels = new Set<PanelId>();
	// CSS owns the transition. Commit the requested state synchronously so
	// another click can reverse it without a stale timer closing the panel.
	private setOpen(panelId: PanelId, panel: HTMLElement, open: boolean) {
		panel.classList.toggle("float-panel-closed", !open);
		panel.inert = !open;
		document
			.querySelector(`[aria-controls="${panelId}"]`)
			?.setAttribute("aria-expanded", String(open));
		if (open) this.activePanels.add(panelId);
		else this.activePanels.delete(panelId);
	}

	async togglePanel(panelId: PanelId, forceState?: boolean): Promise<boolean> {
		const panel = document.getElementById(panelId);
		if (!panel) return false;
		const open = forceState ?? panel.classList.contains("float-panel-closed");
		const closing = open ? this.closeAllPanelsExcept(panelId) : undefined;
		this.setOpen(panelId, panel, open);
		await closing;
		return open;
	}

	async closePanel(panelId: PanelId): Promise<void> {
		const panel = document.getElementById(panelId);
		if (panel && !panel.classList.contains("float-panel-closed")) {
			this.setOpen(panelId, panel, false);
		} else {
			this.activePanels.delete(panelId);
		}
	}

	async closeAllPanelsExcept(exceptPanelId?: PanelId): Promise<void> {
		const others = [...this.activePanels].filter((id) => id !== exceptPanelId);
		await Promise.all(others.map((id) => this.closePanel(id)));
	}
}

// 创建全局浮窗管理器实例
export const panelManager = new PanelManager();

// 将浮窗管理器暴露到全局，方便在其他地方使用
if (typeof window !== "undefined") {
	(window as { panelManager: unknown }).panelManager = panelManager;
}

export default panelManager;
