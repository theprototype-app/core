// @ts-nocheck: a stand-in for the browser's own database, in memory: only the calls src/lib uses, every value copied as the
// browser copies it. Answers come as micro steps, so the test's clock does not hold them.
const later = (f) => queueMicrotask(f);
const copy = (v) => (v === undefined ? undefined : structuredClone(v));
function request(tx, work) {
	const r = { result: undefined, error: null, transaction: tx, addEventListener: (n, f) => (r['on' + n] = f) };
	tx.open++;
	later(() => {
		try { r.result = work(); r.onsuccess?.({ target: r }); } catch (e) { r.error = tx.error = e; r.onerror?.({ target: r, preventDefault() {} }); tx.failed = true; }
		tx.open--;
		later(() => tx.end());
	});
	return r;
}
function transaction(db) {
	const tx = { db, open: 0, error: null, failed: false, ended: false, abort() { tx.failed = true; }, addEventListener: (n, f) => (tx['on' + n] = f), commit() {} };
	tx.end = () => { if (tx.open || tx.ended) return; tx.ended = true; (tx.failed ? tx.onabort ?? tx.onerror : tx.oncomplete)?.({ target: tx }); };
	tx.objectStore = (name) => {
		const s = db.data[name];
		if (!s) throw new Error('no store ' + name);
		const keys = () => [...s.rows.keys()].sort();
		return {
			put: (v, k) => (v = copy(v), request(tx, () => (s.rows.set(k ?? v[s.path], v), k ?? v[s.path]))),
			add: (v, k) => (v = copy(v), request(tx, () => (s.rows.set(k ?? v[s.path], v), k ?? v[s.path]))),
			get: (k) => request(tx, () => copy(s.rows.get(k))),
			getAll: () => request(tx, () => keys().map((k) => copy(s.rows.get(k)))),
			getAllKeys: () => request(tx, keys),
			count: () => request(tx, () => s.rows.size),
			delete: (k) => request(tx, () => void s.rows.delete(k)),
			clear: () => request(tx, () => void s.rows.clear()),
			openCursor: () => {
				const all = keys();
				let i = 0;
				const r = request(tx, () => at());
				const at = () => (i >= all.length ? null : { key: all[i], value: copy(s.rows.get(all[i])), delete: () => request(tx, () => void s.rows.delete(all[i])), continue: () => { i++; tx.open++; later(() => { r.result = at(); r.onsuccess?.({ target: r }); tx.open--; later(() => tx.end()); }); } });
				return r;
			}
		};
	};
	later(() => later(() => tx.end()));
	return tx;
}
export function memoryStore() {
	const all = new Map();
	return {
		open(name) {
			const fresh = !all.has(name);
			const db = all.get(name) ?? { data: {}, close() {}, transaction: () => transaction(db) };
			db.objectStoreNames = { contains: (n) => n in db.data, get length() { return Object.keys(db.data).length; } };
			db.createObjectStore = (n, o) => ((db.data[n] = { rows: new Map(), path: o?.keyPath }), { createIndex() {} });
			all.set(name, db);
			const r = { result: db, error: null, addEventListener: (n, f) => (r['on' + n] = f) };
			later(() => { if (fresh) r.onupgradeneeded?.({ target: r, oldVersion: 0 }); r.onsuccess?.({ target: r }); });
			return r;
		},
		deleteDatabase(name) { all.delete(name); const r = {}; later(() => r.onsuccess?.({ target: r })); return r; }
	};
}
