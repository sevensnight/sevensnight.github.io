import Key from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";

import {
	DEFAULT_SONG,
	LOCAL_PLAYLIST,
	SKIP_ERROR_DELAY,
	STORAGE_KEY_VOLUME,
} from "@/components/widgets/music-player/constants";
import { fetchOnlinePlaylist } from "@/components/widgets/music-player/playlist-source";
import type { RepeatMode, Song } from "@/components/widgets/music-player/types";
import { musicPlayerConfig } from "@/config";
import { resolveAssetUrl } from "@/utils/asset-url";
import { connectMediaSession } from "./now-playing";

const queueKey = [
	"blog:music",
	musicPlayerConfig.mode,
	musicPlayerConfig.server,
	musicPlayerConfig.type,
	musicPlayerConfig.id,
].join(":");

export const favoritesKey = queueKey + ":favorites";

// Signed Meting URLs expire. Persist a stable song identity, never a download URL.
export function trackKey(song: Song): string {
	return song.id ? "id/" + song.id : JSON.stringify([song.title, song.artist]);
}

export interface MusicPlayerState {
	currentSong: Song;
	playlist: Song[];
	currentIndex: number;
	isPlaying: boolean;
	isLoading: boolean;
	currentTime: number;
	duration: number;
	volume: number;
	isMuted: boolean;
	isShuffled: boolean;
	isRepeating: RepeatMode;
	showPlaylist: boolean;
	errorMessage: string;
	showError: boolean;
	isExpanded: boolean;
	isHidden: boolean;
	autoplayFailed: boolean;
	willAutoPlay: boolean;
}

class MusicPlayerStore {
	private audio: HTMLAudioElement | null = null;
	private state: MusicPlayerState;
	private isInitialized = false;
	private media?: ReturnType<typeof connectMediaSession>;
	private playAttempt = 0;
	private lastSavedTime = -1;
	private lastVolume = 0.7;
	private history: number[] = [];
	private shuffleOrder: number[] = [];
	private errorTimer?: ReturnType<typeof setTimeout>;
	private waitingTimer?: ReturnType<typeof setTimeout>;
	private failedSource = false;
	private listeners = new Set<(state: MusicPlayerState) => void>();
	private loadedSourceUrl = "";
	private pendingSeekTime: number | null = null;
	private playbackErrorCount = 0;
	private errorRetryTimer: ReturnType<typeof setTimeout> | null = null;
	private playlistRequest?: AbortController;

	constructor() {
		this.state = this.createInitialState();
	}

	private createInitialState(): MusicPlayerState {
		return {
			currentSong: {
				...DEFAULT_SONG,
				title: i18n(Key.musicPlayerLoading),
				artist: "",
			},
			playlist: [],
			currentIndex: 0,
			isPlaying: false,
			isLoading: false,
			currentTime: 0,
			duration: 0,
			volume: 0.7,
			isMuted: false,
			isShuffled: false,
			isRepeating: 0,
			showPlaylist: false,
			errorMessage: "",
			showError: false,
			isExpanded: false,
			isHidden: false,
			autoplayFailed: false,
			willAutoPlay: false,
		};
	}

	private createSnapshot(): MusicPlayerState {
		return {
			...this.state,
			currentSong: { ...this.state.currentSong },
		};
	}

	// 音频进度会反复广播。只在换歌单时创建只读副本，避免每次重建所有曲目。
	private setPlaylist(tracks: Song[]): void {
		this.state.playlist = tracks.map((track) => Object.freeze({ ...track }));
		Object.freeze(this.state.playlist);
		this.state.currentIndex = 0;
	}

	getState(): MusicPlayerState {
		return this.createSnapshot();
	}

	getAudio(): HTMLAudioElement | null {
		return this.audio;
	}

	subscribe(listener: (state: MusicPlayerState) => void): () => void {
		this.listeners.add(listener);
		listener(this.createSnapshot());
		return () => {
			this.listeners.delete(listener);
		};
	}

	async initialize(): Promise<void> {
		if (typeof window === "undefined" || this.isInitialized) {
			return;
		}
		this.isInitialized = true;

		if (!musicPlayerConfig.enable) {
			return;
		}

		this.audio = new Audio();
		this.audio.preload = "none";
		this.setupAudioListeners();
		this.loadVolumeFromStorage();
		window.addEventListener("pagehide", this.remember);
		document.addEventListener("visibilitychange", this.onVisibility);
		await this.loadPlaylist();
	}

	private setupAudioListeners(): void {
		if (!this.audio) {
			return;
		}

		this.audio.volume = this.state.volume;
		this.audio.muted = this.state.isMuted;

		this.audio.addEventListener("play", () => {
			if (!this.loadedSourceUrl || !this.state.willAutoPlay) return;
			this.state.isPlaying = true;
			this.state.autoplayFailed = false;
			this.broadcastState();
		});
		this.audio.addEventListener("playing", () => {
			if (!this.loadedSourceUrl || !this.state.willAutoPlay) return;
			this.resetErrorRetryBudget();
			clearTimeout(this.waitingTimer);
			this.state.isPlaying = true;
			this.state.isLoading = false;
			this.state.showError = false;
			this.broadcastState();
		});
		this.audio.addEventListener("pause", () => {
			if (!this.loadedSourceUrl || !this.audio?.paused) return;
			// Calls, audio focus changes and the browser's own pause control can
			// interrupt playback without going through the player's pause().
			if (!this.failedSource && !this.audio.error && !this.audio.ended) {
				this.state.willAutoPlay = false;
				this.state.isLoading = false;
				clearTimeout(this.waitingTimer);
			}
			this.state.isPlaying = false;
			this.remember();
			this.broadcastState();
		});
		this.audio.addEventListener("timeupdate", () => {
			if (!this.audio || !this.loadedSourceUrl || this.pendingSeekTime !== null)
				return;
			this.state.currentTime = this.audio.currentTime;
			if (Math.abs(this.state.currentTime - this.lastSavedTime) >= 5)
				this.remember();
			this.broadcastState();
		});
		this.audio.addEventListener("ended", () => this.handleAudioEnded());
		this.audio.addEventListener("error", () => {
			if (this.audio?.error && this.loadedSourceUrl) this.handleAudioError();
		});
		this.audio.addEventListener("loadedmetadata", () =>
			this.handleAudioLoaded(),
		);
		this.audio.addEventListener("loadeddata", () => this.handleAudioLoaded());
		this.audio.addEventListener("waiting", () => this.markWaiting());
		this.audio.addEventListener("loadstart", () => this.markWaiting());
	}

	private markWaiting(): void {
		if (!this.state.willAutoPlay || !this.loadedSourceUrl) return;
		this.state.isLoading = true;
		clearTimeout(this.waitingTimer);
		this.waitingTimer = setTimeout(() => {
			if (this.state.willAutoPlay && this.state.isLoading)
				this.handleAudioError();
		}, 20000);
		this.broadcastState();
	}

	private handleAudioEnded(): void {
		if (!this.audio || !this.loadedSourceUrl) return;
		this.state.currentTime = 0;
		if (
			this.state.isRepeating === 1 ||
			(this.state.playlist.length === 1 &&
				(this.state.isRepeating === 2 || this.state.isShuffled))
		) {
			this.audio.currentTime = 0;
			this.requestPlayback(true);
		} else if (
			!this.state.isShuffled &&
			this.state.isRepeating === 0 &&
			this.state.currentIndex === this.state.playlist.length - 1
		) {
			this.state.isPlaying = false;
			this.state.willAutoPlay = false;
			this.audio.currentTime = 0;
			this.remember();
			this.broadcastState();
		} else {
			this.next(true);
		}
	}

	private handleAudioError(): void {
		if (this.failedSource) return;
		clearTimeout(this.waitingTimer);
		this.failedSource = true;
		this.state.isLoading = false;
		this.state.isPlaying = false;
		this.audio?.pause();
		this.playbackErrorCount += 1;
		const maxAttempts = Math.min(3, Math.max(1, this.state.playlist.length));
		if (
			this.state.willAutoPlay &&
			this.state.playlist.length > 1 &&
			this.playbackErrorCount < maxAttempts
		) {
			this.errorRetryTimer = setTimeout(() => {
				this.errorRetryTimer = null;
				if (!this.state.willAutoPlay) {
					return;
				}
				this.advanceToNext(true);
			}, SKIP_ERROR_DELAY);
			this.showError("这首歌暂时无法播放，准备切换下一首");
		} else {
			this.state.willAutoPlay = false;
			this.showError("暂时无法播放，点播放重试或选择另一首");
		}
	}

	private handleAudioLoaded(): void {
		if (!this.audio || !this.loadedSourceUrl || this.failedSource) return;
		if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
			this.state.duration = this.audio.duration;
			this.state.currentSong = {
				...this.state.currentSong,
				duration: this.state.duration,
			};
		}
		if (this.pendingSeekTime !== null && this.state.duration > 0) {
			const time = Math.min(this.pendingSeekTime, this.state.duration);
			this.audio.currentTime = time;
			this.state.currentTime = time;
			this.pendingSeekTime = null;
		}
		this.broadcastState();
	}

	private loadVolumeFromStorage(): void {
		try {
			const volume = Number.parseFloat(
				localStorage.getItem(STORAGE_KEY_VOLUME) ?? "",
			);
			if (Number.isFinite(volume) && volume >= 0 && volume <= 1) {
				this.state.volume = volume;
				this.state.isMuted = volume === 0;
				if (volume) this.lastVolume = volume;
				if (this.audio) {
					this.audio.volume = volume;
					this.audio.muted = this.state.isMuted;
				}
			}
		} catch {
			/* storage is optional */
		}
	}

	private onVisibility = () => {
		if (document.hidden) this.remember();
	};

	private remember = (): void => {
		if (!this.state.currentSong.url) return;
		const {
			currentSong,
			isMuted,
			isRepeating,
			isShuffled,
			currentTime,
			duration,
		} = this.state;
		this.lastSavedTime = currentTime;
		try {
			localStorage.setItem(
				queueKey,
				JSON.stringify({
					track: trackKey(currentSong),
					position: Math.floor(currentTime),
					duration,
					muted: isMuted,
					repeat: isRepeating,
					shuffle: isShuffled,
					lastVolume: this.lastVolume,
				}),
			);
		} catch {
			/* private browsing, disabled or full storage */
		}
	};

	private restoreSelection(): void {
		let index = -1;
		let position = 0;
		let duration = 0;
		try {
			const saved = JSON.parse(localStorage.getItem(queueKey) ?? "null");
			if (saved) {
				index = this.state.playlist.findIndex(
					(track) => trackKey(track) === saved.track,
				);
				if (Number.isFinite(saved.position) && saved.position >= 0)
					position = saved.position;
				if (Number.isFinite(saved.duration) && saved.duration > 0)
					duration = saved.duration;
				this.state.isShuffled = saved.shuffle === true;
				this.state.isRepeating =
					!this.state.isShuffled && [1, 2].includes(saved.repeat)
						? saved.repeat
						: 0;
				if (
					Number.isFinite(saved.lastVolume) &&
					saved.lastVolume > 0 &&
					saved.lastVolume <= 1
				) {
					this.lastVolume = saved.lastVolume;
				}
				this.state.isMuted = saved.muted === true || this.state.volume === 0;
				if (this.audio) this.audio.muted = this.state.isMuted;
			}
		} catch {
			/* default track */
		}
		if (index < 0) {
			this.selectSong(this.state.playlist[0], false);
			return;
		}
		this.state.currentIndex = index;
		this.selectSong(this.state.playlist[index], false);
		this.state.duration ||= duration;
		if (position > 0 && position < this.state.duration - 1) {
			this.pendingSeekTime = this.state.currentTime = position;
		}
		this.broadcastState();
	}

	private async loadPlaylist(): Promise<void> {
		const mode = musicPlayerConfig.mode ?? "meting";
		const meting_api =
			musicPlayerConfig.meting_api ??
			"https://www.bilibili.uno/api?server=:server&type=:type&id=:id&auth=:auth&r=:r";
		const meting_id = musicPlayerConfig.id ?? "14164869977";
		const meting_server = musicPlayerConfig.server ?? "netease";
		const meting_type = musicPlayerConfig.type ?? "playlist";

		if (mode === "meting") {
			await this.fetchMetingPlaylist(
				meting_api,
				meting_server,
				meting_type,
				meting_id,
			);
		} else {
			this.loadLocalPlaylist();
		}
	}

	private async fetchMetingPlaylist(
		api: string,
		server: string,
		type: string,
		id: string,
	): Promise<void> {
		if (!id || this.playlistRequest) {
			return;
		}

		this.state.isLoading = true;
		this.state.currentSong.title = i18n(Key.musicPlayerLoading);
		this.broadcastState();

		const request = new AbortController();
		this.playlistRequest = request;
		const timeout = setTimeout(() => request.abort(), 8000);
		try {
			const tracks = await fetchOnlinePlaylist(
				api,
				server,
				type,
				id,
				request.signal,
			);
			if (request !== this.playlistRequest) return;
			this.setPlaylist(tracks);
			this.state.showError = false;
			this.state.errorMessage = "";
			if (!tracks.length) {
				this.state.currentSong.title = "暂无可播放的歌曲";
				return;
			}
			this.restoreSelection();
		} catch (_e) {
			if (this.playlistRequest !== request) return;
			this.state.currentSong.title = i18n(Key.musicPlayerErrorPlaylist);
			this.showError(i18n(Key.musicPlayerErrorPlaylist));
		} finally {
			clearTimeout(timeout);
			if (this.playlistRequest === request) {
				this.playlistRequest = undefined;
				this.state.isLoading = false;
				this.broadcastState();
			}
		}
	}

	private loadLocalPlaylist(): void {
		this.setPlaylist(LOCAL_PLAYLIST);
		if (this.state.playlist.length === 0) {
			this.showError("本地播放列表为空");
		} else {
			this.restoreSelection();
		}
	}

	private selectSong(song: Song, autoPlay = true): void {
		if (!song.url) {
			return;
		}
		const songChanged =
			song.url !== this.state.currentSong.url ||
			trackKey(song) !== trackKey(this.state.currentSong);
		if (songChanged) {
			this.releaseAudioSource();
			this.state.currentSong = { ...song };
			this.state.currentTime = 0;
			this.state.isPlaying = false;
			this.state.showError = false;
			this.lastSavedTime = -1;
			this.state.duration = song.duration;
			this.state.isLoading = false;
			this.pendingSeekTime = null;
		}
		this.state.willAutoPlay = autoPlay;
		if (autoPlay) {
			this.remember();
			this.requestPlayback(false);
		}
		this.broadcastState();
	}

	private releaseAudioSource(): void {
		if (!this.audio || !this.loadedSourceUrl) {
			return;
		}
		clearTimeout(this.waitingTimer);
		this.playAttempt++;
		this.loadedSourceUrl = "";
		this.audio.pause();
		this.audio.removeAttribute("src");
		this.audio.load();
	}

	private ensureAudioSource(): boolean {
		if (!this.audio || !this.state.currentSong.url) {
			return false;
		}

		const sourceUrl = resolveAssetUrl(this.state.currentSong.url);
		if (sourceUrl === this.loadedSourceUrl && !this.failedSource) {
			return true;
		}

		this.failedSource = false;
		this.loadedSourceUrl = sourceUrl;
		this.state.isLoading = true;
		this.audio.src = sourceUrl;
		this.audio.load();
		return true;
	}

	private requestPlayback(resetErrorBudget: boolean): void {
		if (!this.audio || !this.state.currentSong.url) {
			return;
		}
		if (resetErrorBudget) {
			this.resetErrorRetryBudget();
		}
		this.state.willAutoPlay = true;
		if (!this.ensureAudioSource()) {
			return;
		}

		this.media ??= connectMediaSession(this);
		const attempt = ++this.playAttempt;
		this.state.showError = false;
		this.state.autoplayFailed = false;
		this.markWaiting();
		const rejected = (error: unknown) => {
			if (attempt !== this.playAttempt || !this.state.willAutoPlay) return;
			if (error instanceof Error && error.name === "NotAllowedError") {
				clearTimeout(this.waitingTimer);
				this.state.autoplayFailed = true;
				this.state.willAutoPlay = false;
				this.state.isPlaying = false;
				this.state.isLoading = false;
				this.showError("浏览器暂停了播放，请再次点播放");
			} else {
				this.handleAudioError();
			}
		};
		try {
			this.audio.play()?.catch(rejected);
		} catch (error) {
			rejected(error);
		}
	}

	private resetErrorRetryBudget(): void {
		this.playbackErrorCount = 0;
		if (this.errorRetryTimer !== null) {
			clearTimeout(this.errorRetryTimer);
			this.errorRetryTimer = null;
		}
	}

	private showError(message: string): void {
		this.state.errorMessage = message;
		this.state.showError = true;
		clearTimeout(this.errorTimer);
		this.errorTimer = setTimeout(() => {
			this.state.showError = false;
			this.broadcastState();
		}, 3000);
		this.broadcastState();
	}

	hideError(): void {
		this.state.showError = false;
		this.broadcastState();
	}

	async retryPlaylist(): Promise<void> {
		if (!this.audio || this.playlistRequest || this.state.playlist.length)
			return;
		this.state.showError = false;
		await this.loadPlaylist();
	}

	toggle(): void {
		if (this.audio && !this.state.playlist.length && !this.playlistRequest) {
			void this.loadPlaylist().then(() => {
				if (this.state.playlist.length) this.play();
			});
			return;
		}
		if (!this.audio || !this.state.currentSong.url) {
			return;
		}
		if (this.state.isPlaying || this.state.willAutoPlay) {
			this.pause();
		} else {
			this.requestPlayback(true);
		}
	}

	play(): void {
		if (!this.audio || !this.state.currentSong.url) {
			return;
		}
		this.requestPlayback(true);
	}

	pause(): void {
		if (!this.audio || !this.state.currentSong.url) {
			return;
		}
		this.playAttempt++;
		this.state.willAutoPlay = false;
		this.state.isPlaying = false;
		this.state.isLoading = false;
		this.state.showError = false;
		this.resetErrorRetryBudget();
		clearTimeout(this.waitingTimer);
		this.audio.pause();
		this.remember();
		this.broadcastState();
	}

	next(autoPlay = true): void {
		this.resetErrorRetryBudget();
		this.advanceToNext(autoPlay);
	}

	private advanceToNext(autoPlay: boolean): void {
		if (this.state.playlist.length <= 1) {
			return;
		}

		let newIndex: number;
		if (this.state.isShuffled) {
			if (!this.shuffleOrder.length) {
				this.shuffleOrder = this.state.playlist
					.map((_, i) => i)
					.filter((i) => i !== this.state.currentIndex);
				for (let i = this.shuffleOrder.length - 1; i > 0; i--) {
					const j = Math.floor(Math.random() * (i + 1));
					[this.shuffleOrder[i], this.shuffleOrder[j]] = [
						this.shuffleOrder[j],
						this.shuffleOrder[i],
					];
				}
			}
			this.history.push(this.state.currentIndex);
			if (this.history.length > this.state.playlist.length)
				this.history.shift();
			newIndex = this.shuffleOrder.pop()!;
		} else {
			newIndex =
				this.state.currentIndex < this.state.playlist.length - 1
					? this.state.currentIndex + 1
					: 0;
		}

		this.state.currentIndex = newIndex;
		this.selectSong(this.state.playlist[newIndex], autoPlay);
	}

	prev(): void {
		if (this.state.playlist.length <= 1) {
			return;
		}
		this.resetErrorRetryBudget();
		const previous = this.state.isShuffled ? this.history.pop() : undefined;
		if (previous !== undefined) this.shuffleOrder.push(this.state.currentIndex);
		const newIndex =
			previous ??
			(this.state.currentIndex + this.state.playlist.length - 1) %
				this.state.playlist.length;
		this.state.currentIndex = newIndex;
		this.selectSong(this.state.playlist[newIndex], true);
	}

	playIndex(index: number): void {
		if (
			!Number.isInteger(index) ||
			index < 0 ||
			index >= this.state.playlist.length
		) {
			return;
		}
		this.resetErrorRetryBudget();
		if (this.state.isShuffled && index !== this.state.currentIndex) {
			this.shuffleOrder = [];
			this.history.push(this.state.currentIndex);
			if (this.history.length > this.state.playlist.length)
				this.history.shift();
		}
		this.state.currentIndex = index;
		this.selectSong(this.state.playlist[index], true);
	}

	seek(time: number): void {
		if (!this.audio || !this.state.currentSong.url) {
			return;
		}
		if (
			Number.isFinite(time) &&
			time >= 0 &&
			(!this.state.duration || time <= this.state.duration)
		) {
			this.pendingSeekTime = time;
			if (this.loadedSourceUrl && this.audio.readyState >= 1) {
				this.audio.currentTime = time;
				this.pendingSeekTime = null;
			}
			this.state.currentTime = time;
			this.remember();
			this.broadcastState();
		}
	}

	setVolume(volume: number): void {
		if (!Number.isFinite(volume)) return;
		const clampedVolume = Math.max(0, Math.min(1, volume));
		if (clampedVolume > 0) this.lastVolume = clampedVolume;
		this.state.volume = clampedVolume;
		this.state.isMuted = clampedVolume === 0;
		if (this.audio) {
			this.audio.volume = clampedVolume;
			this.audio.muted = this.state.isMuted;
		}
		try {
			localStorage.setItem(STORAGE_KEY_VOLUME, String(clampedVolume));
		} catch {
			/* optional */
		}
		this.remember();
		this.broadcastState();
	}

	toggleMute(): void {
		if (this.state.volume === 0) {
			this.setVolume(this.lastVolume);
			return;
		}
		this.state.isMuted = !this.state.isMuted;
		if (this.audio) {
			this.audio.muted = this.state.isMuted;
		}
		this.remember();
		this.broadcastState();
	}

	toggleShuffle(): void {
		this.history = [];
		this.shuffleOrder = [];
		this.state.isShuffled = !this.state.isShuffled;
		if (this.state.isShuffled) {
			this.state.isRepeating = 0;
		}
		this.remember();
		this.broadcastState();
	}

	toggleRepeat(): void {
		this.state.isRepeating = ((this.state.isRepeating + 1) % 3) as RepeatMode;
		if (this.state.isRepeating !== 0) {
			this.state.isShuffled = false;
		}
		this.remember();
		this.broadcastState();
	}

	toggleMode(): void {
		if (this.state.isShuffled) {
			this.toggleShuffle();
			return;
		}
		if (this.state.isRepeating === 2) {
			this.toggleRepeat();
			this.toggleShuffle();
			return;
		}
		this.toggleRepeat();
	}

	togglePlaylist(): void {
		this.state.showPlaylist = !this.state.showPlaylist;
		this.broadcastState();
	}

	toggleExpanded(): void {
		this.state.isExpanded = !this.state.isExpanded;
		// 保持与原先 usePlayerState.toggleExpandedUI 一致的联动行为：
		// 展开时强制取消隐藏，并关闭播放列表，避免状态组合异常
		if (this.state.isExpanded) {
			this.state.showPlaylist = false;
			this.state.isHidden = false;
		}
		this.broadcastState();
	}

	toggleHidden(): void {
		this.state.isHidden = !this.state.isHidden;
		// 保持与原先 usePlayerState.toggleHiddenUI 一致的联动行为：
		// 隐藏时收起播放器并关闭播放列表，防止展开 UI 悬挂在小球旁边
		if (this.state.isHidden) {
			this.state.isExpanded = false;
			this.state.showPlaylist = false;
		}
		this.broadcastState();
	}

	canSkip(): boolean {
		return this.state.playlist.length > 1;
	}

	setProgress(percent: number): void {
		if (!this.audio || !this.state.currentSong.url) {
			return;
		}
		const newTime = percent * this.state.duration;
		this.seek(newTime);
	}

	private broadcastState(): void {
		const snapshot = this.createSnapshot();
		this.media?.update(snapshot);

		for (const listener of this.listeners) {
			listener(snapshot);
		}

		if (typeof window === "undefined") {
			return;
		}
		window.dispatchEvent(
			new CustomEvent("music-sidebar:state", {
				detail: snapshot,
			}),
		);
	}

	destroy(): void {
		if (!this.isInitialized || typeof window === "undefined") return;
		this.playlistRequest?.abort();
		this.playlistRequest = undefined;
		this.remember();
		window.removeEventListener("pagehide", this.remember);
		document.removeEventListener("visibilitychange", this.onVisibility);
		this.media?.close();
		this.media = undefined;
		this.resetErrorRetryBudget();
		clearTimeout(this.errorTimer);
		this.releaseAudioSource();
		this.audio = null;
		this.pendingSeekTime = null;
		this.history = [];
		this.shuffleOrder = [];
		this.lastVolume = 0.7;
		this.failedSource = false;
		this.state = this.createInitialState();
		this.isInitialized = false;
	}
}

export const musicPlayerStore = new MusicPlayerStore();
