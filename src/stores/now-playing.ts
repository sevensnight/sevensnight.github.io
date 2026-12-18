import type { musicPlayerStore, MusicPlayerState } from "./musicPlayerStore";

// Keep media controls optional. Unsupported actions on e.g. an older iOS
// version must not prevent registration of the other actions.
export function connectMediaSession(player: typeof musicPlayerStore) {
	const session = globalThis.navigator?.mediaSession;
	if (!session) return;
	const steps: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> =
		{
			play: () => player.play(),
			pause: () => player.pause(),
			stop: () => {
				player.pause();
				player.seek(0);
			},
			previoustrack: () => player.prev(),
			nexttrack: () => player.next(),
			seekto: ({ seekTime }) => {
				if (seekTime !== undefined) player.seek(seekTime);
			},
			seekbackward: ({ seekOffset }) =>
				player.seek(
					Math.max(0, player.getState().currentTime - (seekOffset || 10)),
				),
			seekforward: ({ seekOffset }) => {
				const { currentTime, duration } = player.getState();
				player.seek(Math.min(duration, currentTime + (seekOffset || 10)));
			},
		};
	const controls: MediaSessionAction[] = [];
	for (const action of Object.keys(steps) as MediaSessionAction[]) {
		try {
			session.setActionHandler(action, steps[action]!);
			controls.push(action);
		} catch {
			/* unsupported */
		}
	}
	let track = "";
	let lastSecond = -1;
	let playing = false;
	return {
		update({
			currentSong,
			currentTime,
			duration,
			isPlaying,
		}: MusicPlayerState) {
			if (!currentSong.url) return;
			const changed = track !== currentSong.url;
			if (changed) {
				track = currentSong.url;
				lastSecond = -1;
				const { title, artist, cover } = currentSong;
				try {
					session.metadata = new MediaMetadata({
						title,
						artist,
						artwork: cover
							? [{ src: new URL(cover, location.origin).href }]
							: [],
					});
				} catch {
					/* unavailable metadata or cover */
				}
			}
			const second = Math.floor(currentTime);
			if (second === lastSecond && playing === isPlaying) return;
			lastSecond = second;
			playing = isPlaying;
			try {
				session.playbackState = isPlaying ? "playing" : "paused";
				if (duration > 0 && Number.isFinite(duration)) {
					session.setPositionState?.({
						duration,
						position: Math.min(duration, Math.max(0, currentTime)),
						playbackRate: 1,
					});
				} else if (changed) session.setPositionState?.();
			} catch {
				/* position reporting is optional */
			}
		},
		close() {
			for (const name of controls) session.setActionHandler(name, null);
			session.metadata = null;
			session.playbackState = "none";
		},
	};
}
