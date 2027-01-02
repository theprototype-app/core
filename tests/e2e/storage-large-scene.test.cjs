// A SAVED SCENE LARGER THAN THE BROWSER TAKES AS ONE VALUE (Chrome: about 127 MB). It is stored in parts (src/lib/idb.js)
// and must come back whole, a failed or interrupted write must leave the save before it, and older saves must still load.
//
// Run: APP_URL=https://localhost:5173/ npm run e2e -- storage-large-scene
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	// 1. A SCENE LARGER THAN CHROME TAKES AS ONE VALUE (about 127 MB): it is stored in parts and comes back whole. The
	// -0 in it (common in rounded normals) must not get it refused. The premise puts the same value straight into the
	// store, past our wrapper, and must see the browser refuse it.
	const large = await A.page.evaluate(async () => {
		const idb = window.__tp.test.v1.idb;
		const value = { id: 'large', name: 'Large', objects: Array.from({ length: 150 }, (_, i) => ({ i, zero: -0, data: String(i % 10).repeat(1024 * 1024) })) };
		const raw = await new Promise((resolve) => {
			const open = indexedDB.open('theprototype');
			open.onsuccess = () => {
				const done = (/** @type {string} */ r) => (open.result.close(), resolve(r));
				try {
					const tx = open.result.transaction('snapshots', 'readwrite');
					tx.objectStore('snapshots').put(value, 'large-one-raw');
					tx.oncomplete = () => done('stored');
					tx.onabort = tx.onerror = () => done('refused: ' + tx.error);
				} catch (e) {
					done('refused: ' + e);
				}
			};
		});
		let back;
		try {
			await idb.idbPut('large-one', value);
			back = await idb.idbGet('large-one');
		} catch (e) {
			return { raw, put: 'threw: ' + e };
		}
		const same = back.name === 'Large' && back.objects.length === 150 && back.objects.every((o, i) => o.i === i && o.zero === 0 && o.data === value.objects[i].data);
		return { raw, put: same ? 'whole' : 'damaged' };
	});
	h.check(/refused.*too large/i.test(large.raw), `1 premise: the browser refuses 150 MB as one value (${String(large.raw).slice(0, 120)})`);
	h.check(large.put === 'whole', `1: the same value is stored and read back whole (${String(large.put).slice(0, 120)})`);

	// 2. ALL OR NOTHING. The value in parts is ONE record in ONE transaction: a full disk in the middle of it leaves the
	// save that was there before.
	const full = await A.page.evaluate(async () => {
		const idb = window.__tp.test.v1.idb;
		const big = (/** @type {string} */ name) => ({ id: 'half', name, objects: Array.from({ length: 150 }, () => name[0].repeat(1024 * 1024)) });
		await idb.idbPut('large-half', big('Before')).catch(() => {});
		idb.debugForceNextTx('quota'); // the refused one-value try throws before it, so this meets the write in parts
		const put = await idb.idbPut('large-half', big('After')).then(() => 'stored', (/** @type {any} */ e) => e.name);
		idb.debugForceNextTx(null);
		const back = await idb.idbGet('large-half');
		return { put, name: back?.name, whole: back?.objects?.length === 150 && back.objects.every((/** @type {string} */ o) => o === 'B'.repeat(1024 * 1024)) };
	});
	h.check(full.put === 'QuotaExceededError', `2 premise: the write in parts met a full disk (${full.put})`);
	h.check(full.name === 'Before' && full.whole, `2: the previous save is intact after it (${JSON.stringify(full)})`);

	// 3. A TAB CLOSED DURING THE WRITE: it closes the moment the browser has taken the write in parts and has not said it
	// is done. The other tab reads the old save or the new one, whole.
	await A.page.evaluate(() => window.__tp.test.v1.idb.idbPut('large-half', { id: 'half', name: 'Before', objects: ['B'] }));
	const tab = await A.page.context().newPage();
	await tab.goto(A.page.url().split('#')[0], { waitUntil: 'domcontentloaded', timeout: 90000 });
	await tab.waitForFunction(() => !!window.__tp?.test?.v1?.idb, null, { timeout: 90000 });
	const inFlight = tab.waitForEvent('console', { predicate: (m) => m.text() === 'large write in flight', timeout: 60000 });
	await tab.evaluate(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			const request = put.call(this, value, key); // throws for the one-value try, so only the write in parts gets here
			if (key === 'large-half') console.log('large write in flight');
			return request;
		};
		const value = { id: 'half', name: 'After', objects: Array.from({ length: 150 }, () => 'A'.repeat(1024 * 1024)) };
		setTimeout(() => window.__tp.test.v1.idb.idbPut('large-half', value), 0);
	});
	const reached = await inFlight.then(() => true, () => false);
	await tab.close();
	const kept = await A.page.evaluate(async () => {
		const v = await window.__tp.test.v1.idb.idbGet('large-half');
		if (v?.name === 'Before') return v.objects.length === 1 && v.objects[0] === 'B' ? 'old' : 'HALF';
		return v?.name === 'After' && v.objects.length === 150 && v.objects.every((/** @type {string} */ o) => o === 'A'.repeat(1024 * 1024)) ? 'new' : 'HALF';
	});
	h.check(reached, '3 premise: the tab closed while its write in parts was in flight');
	h.check(kept === 'old' || kept === 'new', `3: a tab closed mid-write leaves a whole save, never half of one (${kept})`);

	// 4. AN OLD SAVED SCENE (one plain value, put past our wrapper) still loads, and so does the same scene kept in parts.
	for (const kind of ['one value', 'in parts']) {
		const loaded = await A.page.evaluate(async (kind) => {
			const { sessions, idb, objectsGroup } = window.__tp.test.v1;
			const count = () => {
				/** @type {any} */
				let group;
				objectsGroup.subscribe((/** @type {any} */ g) => (group = g))();
				return group.children.length;
			};
			for (let i = 0; i < 3; i++) await window.__tp.test.v1.commandsHandler.sceneCommand('/create Box 1 1 1');
			const made = count();
			const payload = JSON.parse(JSON.stringify(sessions.buildSessionPayload('large ' + kind)));
			payload.id = 'large-scene';
			const key = 'session:' + payload.id;
			let refused = false;
			if (kind === 'in parts') payload.ballast = Array.from({ length: 150 }, () => 'z'.repeat(1024 * 1024));
			await new Promise((resolve) => {
				const open = indexedDB.open('theprototype');
				open.onsuccess = () => {
					const done = () => (open.result.close(), resolve(null));
					try {
						const tx = open.result.transaction('snapshots', 'readwrite');
						tx.objectStore('snapshots').put(payload, key);
						tx.oncomplete = done;
						tx.onabort = tx.onerror = () => ((refused = true), done());
					} catch {
						refused = true;
						done();
					}
				};
			});
			if (refused) await idb.idbPut(key, payload).catch(() => {});
			await window.__tp.test.v1.commandsHandler.sceneCommand('/clear all');
			const cleared = count();
			const stored = await sessions.getSession(payload.id);
			if (stored) await sessions.applySession(stored, { backup: false });
			await idb.idbDelete(key);
			return { made, refused, cleared, now: count() };
		}, kind);
		h.check(loaded.made >= 3 && loaded.cleared === 0 && loaded.refused === (kind === 'in parts'), `4 premise: a scene with objects, stored as ${kind} (${JSON.stringify(loaded)})`);
		h.check(loaded.now === loaded.made, `4: the scene stored as ${kind} loads with all its objects`);
	}

	// 5. ONE SAVED SCENE THAT CANNOT BE READ costs its own row, never the whole Sessions list.
	const listed = await A.page.evaluate(async () => {
		const { sessions, idb } = window.__tp.test.v1;
		await idb.idbPut('session:large-good', { ...sessions.buildSessionPayload('large good'), id: 'large-good' });
		await idb.idbPut('session:large-bad', { id: 'large-bad', name: 'large bad', createdAt: 1, objects: { __idbJson: 1, json: new Blob(['[1, 2']) } });
		const bad = await idb.idbGet('session:large-bad').then(() => 'read', () => 'refused');
		await sessions.loadSessions();
		/** @type {any[]} */
		let list = [];
		sessions.sessions.subscribe((/** @type {any[]} */ v) => (list = v))();
		for (const k of ['session:large-good', 'session:large-bad']) await idb.idbDelete(k);
		return { bad, good: list.some((m) => m.id === 'large-good') };
	});
	h.check(listed.bad === 'refused', `5 premise: the damaged record cannot be read (${listed.bad})`);
	h.check(listed.good, '5: the other saved scene is still in the list');

	await A.page.evaluate(async () => {
		for (const k of ['large-one', 'large-one-raw', 'large-half']) await window.__tp.test.v1.idb.idbDelete(k);
	});
	await h.finish(browser);
});
