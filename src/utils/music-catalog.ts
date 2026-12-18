// The build and player accept only the same, reduced public catalog format.
export interface MusicCatalog {
	version: 1;
	playlistId: string;
	tracks: {
		id: number;
		title: string;
		artist: string;
		pic: string;
		duration: number;
	}[];
}

export function isMusicCatalog(
	value: unknown,
	playlistId: string,
): value is MusicCatalog {
	const catalog = value as MusicCatalog | null;
	if (
		catalog?.version !== 1 ||
		catalog.playlistId !== playlistId ||
		!Array.isArray(catalog.tracks)
	)
		return false;
	const seen = new Set<number>();
	for (const song of catalog.tracks) {
		if (
			!Number.isSafeInteger(song?.id) ||
			song.id < 1 ||
			seen.has(song.id) ||
			typeof song.title !== "string" ||
			!song.title.trim() ||
			typeof song.artist !== "string" ||
			typeof song.pic !== "string" ||
			!Number.isFinite(song.duration) ||
			song.duration < 0
		)
			return false;
		seen.add(song.id);
	}
	return true;
}
