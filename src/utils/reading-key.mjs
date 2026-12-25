// Short, reproducible DOM identifiers. Adding a different block ahead of a
// shared link must not change its destination. Identical blocks get a suffix.
export function readingKey(source) {
	let key = 2166136261;
	for (let i = 0; i < source.length; i++) {
		key = Math.imul(key ^ source.charCodeAt(i), 16777619);
	}
	return (key >>> 0).toString(36);
}

export function parseCodeAnchor(hash) {
	const parts = /^#?code-([a-z\d]{1,8})(?:-([1-9]\d{0,4}))?-L([1-9]\d{0,6})(?:-L([1-9]\d{0,6}))?$/.exec(
		hash,
	);
	if (!parts) return;
	const [, key, occurrence, first, last] = parts;
	const start = Number(first);
	const end = Number(last || first);
	if (end < start) return;
	return { key, index: Number(occurrence || 1) - 1, start, end };
}
