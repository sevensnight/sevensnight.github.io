// The drawer unmounts when closed. Keep failed writes for this page only.
const temporary = new Map<string, ReadonlySet<string>>();

export function hasTemporaryFavorites(key: string) {
	return temporary.has(key);
}

export function readFavorites(key: string): ReadonlySet<string> {
	const pending = temporary.get(key);
	if (pending) return pending;
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
		if (Array.isArray(saved)) {
			return new Set(
				saved.filter(
					(id): id is string => typeof id === "string" && id.length > 0,
				),
			);
		}
	} catch {
		// Storage can be unavailable or contain malformed data.
	}
	return new Set();
}

export function saveFavorites(key: string, ids: ReadonlySet<string>): boolean {
	try {
		if (ids.size) localStorage.setItem(key, JSON.stringify([...ids]));
		else localStorage.removeItem(key);
		temporary.delete(key);
		return true;
	} catch {
		temporary.set(key, ids);
		return false;
	}
}
