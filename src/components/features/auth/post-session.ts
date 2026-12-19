// Only the key for this particular encrypted page may survive a tab refresh.
// Never put the user's password into storage or a document-wide event.
type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function decode(data: string) {
	return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}

export async function unlockInTab(
	payload: string,
	path: string,
	storage: TabStorage | undefined,
	password?: string,
): Promise<string | undefined> {
	const name = "blog:post-key:" + path;
	// Fresh salt on every build. Discard a cache entry after republication.
	const version = payload.slice(0, 24) + ":";
	let saved: string | null = null;
	try {
		storage?.removeItem("page-password-" + path);
		saved = storage?.getItem(name) ?? null;
		if (saved && !saved.startsWith(version)) {
			storage?.removeItem(name);
			saved = null;
		}
	} catch {
		storage = undefined;
	}
	if (password === undefined && !saved) return;

	try {
		// Existing wire format: salt (16), IV (12), GCM tag (16), ciphertext.
		const bytes = decode(payload);
		let raw: Uint8Array<ArrayBuffer>;
		if (password !== undefined) {
			const material = await crypto.subtle.importKey(
				"raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"],
			);
			raw = new Uint8Array(await crypto.subtle.deriveBits({
				name: "PBKDF2", hash: "SHA-256", iterations: 100000, salt: bytes.subarray(0, 16),
			}, material, 256));
		} else {
			raw = decode(saved!.slice(version.length));
		}
		const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
		const combined = new Uint8Array(bytes.length - 28);
		combined.set(bytes.subarray(44));
		combined.set(bytes.subarray(28, 44), bytes.length - 44);
		const plain = await crypto.subtle.decrypt(
			{ name: "AES-GCM", iv: bytes.subarray(16, 28) }, key, combined,
		);
		const decoded = new TextDecoder().decode(plain);
		const prefix = "MIZUKI-VERIFY:";
		if (!decoded.startsWith(prefix)) throw new Error("Invalid post format");
		if (password !== undefined) {
			try {
				storage?.setItem(name, version + btoa(String.fromCharCode(...raw)));
			} catch {
				// Private browsing can disallow session storage. Reading still works.
			}
		}
		raw.fill(0);
		return decoded.slice(prefix.length);
	} catch (error) {
		if (password !== undefined) throw error;
		// Stale or unusable tab data should lead to a clean password prompt.
		try { storage?.removeItem(name); } catch { /* Storage disabled. */ }
		return undefined;
	}
}
