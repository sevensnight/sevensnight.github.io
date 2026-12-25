export interface PageState {
	path: string;
	favorite?: boolean;
	later?: boolean;
	visitedAt?: number;
}
export type MarkType = "passage" | "heading" | "code" | "formula" | "image";
export interface Bookmark {
	id: string;
	path: string;
	type: MarkType;
	anchor: string;
	label: string;
	note: string;
	time: number;
}

let database: Promise<IDBDatabase> | undefined;
function open() {
	if (!database) {
		database = new Promise((resolve, reject) => {
			const request = indexedDB.open("sn-reading", 1);
			request.onupgradeneeded = () => {
				const db = request.result;
				db.createObjectStore("pages", { keyPath: "path" });
				const marks = db.createObjectStore("marks", { keyPath: "id" });
				marks.createIndex("path", "path");
			};
			request.onsuccess = () => {
				request.result.onversionchange = () => {
					request.result.close();
					database = undefined;
				};
				resolve(request.result);
			};
			request.onerror = () => reject(request.error);
		});
		database.catch(() => {
			database = undefined;
		});
	}
	return database;
}
function result<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}
function complete(tx: IDBTransaction) {
	return new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
	});
}

export async function readLibrary() {
	const tx = (await open()).transaction(["pages", "marks"]);
	const [pages, marks] = await Promise.all([
		result<PageState[]>(tx.objectStore("pages").getAll()),
		result<Bookmark[]>(tx.objectStore("marks").getAll()),
	]);
	return { pages, marks };
}

export async function articleMarks(path: string) {
	const tx = (await open()).transaction("marks");
	return result<Bookmark[]>(tx.objectStore("marks").index("path").getAll(path));
}

export async function changePage(path: string, patch: Partial<Omit<PageState, "path">>) {
	const tx = (await open()).transaction("pages", "readwrite");
	const store = tx.objectStore("pages");
	const current = store.get(path);
	current.onsuccess = () => {
		const next = { ...current.result, ...patch, path };
		if (!next.favorite && !next.later && !next.visitedAt) store.delete(path);
		else store.put(next);
	};
	await complete(tx);
}

export async function writeMark(mark: Bookmark, remove = false) {
	const tx = (await open()).transaction("marks", "readwrite");
	const store = tx.objectStore("marks");
	if (remove) store.delete(mark.id);
	else store.put({ ...mark, time: Date.now() });
	await complete(tx);
	document.dispatchEvent(new CustomEvent("study:marks", { detail: mark.path }));
}
export function bookmark(
	path: string,
	type: MarkType,
	anchor: string,
	label: string,
	note = "",
): Bookmark {
	return {
		id: path + "#" + anchor,
		path,
		type,
		anchor,
		label: label.slice(0, 2400),
		note,
		time: Date.now(),
	};
}
