// Short, reproducible DOM identifiers. Adding a different block ahead of a
// shared link must not change its destination. Identical blocks get a suffix.
export function readingKey(source) {
	let key = 2166136261;
	for (let i = 0; i < source.length; i++) {
		key = Math.imul(key ^ source.charCodeAt(i), 16777619);
	}
	return (key >>> 0).toString(36);
}
