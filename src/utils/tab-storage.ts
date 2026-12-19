// Some privacy modes throw even when reading window.sessionStorage.
// A blocked preference cache should not stop an island from mounting.
export function readTabValue(key: string): string | null {
	try {
		return sessionStorage.getItem(key);
	} catch {
		return null;
	}
}

export function writeTabValue(key: string, value: string | null) {
	try {
		if (value === null) sessionStorage.removeItem(key);
		else sessionStorage.setItem(key, value);
	} catch {
		// Keep the current preference in component state.
	}
}
