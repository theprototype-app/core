// dataloss-restore (owner bug 20 Dec): the session-restore copy must hold the LATEST state when the
// tab closes after edits, also on a large scene, and when it cannot (a write that failed or timed
// out), the restore must say the copy is older than the last change instead of looking current.
//   1. a change queued behind a running write on a HIDDEN page is written right after it (main: it
//      waited for the 30 s+ debounce a closing page never reaches), on a ~24 MB scene
//   2. a change on a hidden page is saved within seconds (main: the 30 s cadence)
//   3. a write that failed leaves the older copy, and the restore prompt says it is older
//   4. a current copy shows no such line
// "Closed" = autosave switched off before the reload, so the reload's own flush cannot write
// (a killed tab does not get one either).
const h = require('./helpers.cjs');

const v1 = 'window.__tp.test.v1';

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	const latest = () =>
		page.evaluate(async () => {
			const s = await window.__tp.test.v1.idb.idbGet('latest');
			return s ? { ts: s.ts, changedAt: s.changedAt ?? null, objects: s.objects } : null;
		});
	const state = () =>
		page.evaluate(() => ({
			saving: window.__tp.test.v1.autosave.isSaving(),
			dirty: window.__tp.test.v1.autosave.isDirty()
		}));
	const hide = () =>
		page.evaluate(() => {
			Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
			document.dispatchEvent(new Event('visibilitychange'));
		});
	const offer = () =>
		page.evaluate(
			() => new Promise((r) => window.__tp.test.v1.autosave.restoreAvailable.subscribe((v) => r(v ? { objects: v.objects, newerChangeAt: v.newerChangeAt ?? 0 } : null))())
		);
	const closeAndReopen = async () => {
		await page.evaluate(() => window.__tp.test.v1.autosave.autosaveEnabled.set(false));
		await h.freshReload(A);
		await page.evaluate(() => window.__tp.test.v1.autosave.autosaveEnabled.set(true));
		await h.eventually(offer, (v) => !!v, 'the restore offer appears after the reopen');
		return (await offer()) ?? {};
	};

	// --- 1. big scene: a change during a running write, then the page goes hidden -----------------
	const big = await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		await t.autosave.clearSavedSession();
		t.commandsHandler.sceneCommand('/create box');
		const g = await new Promise((r) => t.objectsGroup.subscribe(r)());
		const box = g.children[g.children.length - 1];
		box.name = 'BigBox';
		// ~24 MB snapshot: a box with 230 segments a side (the size the owner's farm scene saves at)
		const Geo = box.geometry.constructor;
		box.geometry.dispose();
		box.geometry = new Geo(1, 1, 1, 230, 230, 230);
		t.pokeScene();
		const t0 = performance.now();
		await t.autosave.saveNow();
		let st;
		t.autosave.autosaveStatus.subscribe((v) => (st = v))();
		return { uuid: box.uuid, ms: Math.round(performance.now() - t0), bytes: st.lastBytes, error: st.lastError };
	});
	h.check(big.bytes > 15e6 && !big.error, `setup: the big scene saved (${(big.bytes / 1e6).toFixed(1)} MB in ${big.ms} ms)`);

	const moveAt = await page.evaluate(async (uuid) => {
		const t = window.__tp.test.v1;
		const g = await new Promise((r) => t.objectsGroup.subscribe(r)());
		const box = g.children.find((c) => c.uuid === uuid);
		box.position.y = 0.5;
		t.pokeScene();
		// the AI's save: a write starts, and the next change lands while it runs. The put is held for
		// 3 s (a slow phone disk) so the change is certainly after the snapshot was taken.
		t.idb.debugTimeoutMs(3000);
		t.idb.debugForceNextTx('stall');
		const w0 = performance.now();
		window.__heldWrite = t.autosave.saveNow().then(() => Math.round(performance.now() - w0));
		await new Promise((r) => {
			const iv = setInterval(() => {
				let st;
				t.autosave.autosaveStatus.subscribe((v) => (st = v))();
				if (st.lastError || performance.now() - w0 > 1500) clearInterval(iv), r();
			}, 50);
		});
		box.position.x = 7;
		t.pokeScene();
		return Date.now();
	}, big.uuid);
	const during = await state();
	h.check(during.saving, 'setup: the move landed while the big write was running');
	await hide();
	const heldMs = await page.evaluate(() => window.__heldWrite);
	await page.evaluate(() => window.__tp.test.v1.idb.debugTimeoutMs(null));
	h.check(heldMs >= 2500, `setup: the running write was held (${heldMs} ms)`);
	// main: the queued change waited for the cadence (2 min after a 0.5 s export), the page closed first
	await h.eventually(state, (s) => !s.saving && !s.dirty, 'the hidden page writes the queued change right after the running write', 25000);
	h.check(moveAt > 0, 'setup: the move time was taken');

	const o1 = await closeAndReopen();
	h.check(o1.newerChangeAt === 0, 'the restore offer is current (no older-copy line)');
	await page.evaluate(() => window.__tp.test.v1.autosave.restoreSnapshot());
	const readBig = () =>
		page.evaluate(async () => {
			const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			const box = g.children.find((c) => c.name === 'BigBox');
			return box ? { x: box.position.x, verts: box.geometry?.attributes?.position?.count ?? 0 } : null;
		});
	await h.eventually(readBig, (v) => !!v && v.verts > 100000, 'the big box came back from the restore', 60000);
	const back = (await readBig()) ?? { x: NaN };
	h.check(Math.abs(back.x - 7) < 1e-3, `the restored big box holds the LAST change (x ${back.x})`);

	// --- 2. a change on a hidden page is saved within seconds --------------------------------------
	await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		await t.autosave.clearSavedSession();
		t.commandsHandler.sceneCommand('/clear');
	}).catch(() => {});
	await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		for (let i = 0; i < 3; i++) t.commandsHandler.sceneCommand('/create box');
		await t.autosave.saveNow();
	});
	await hide();
	await page.waitForTimeout(300);
	const hiddenEditAt = await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		const g = await new Promise((r) => t.objectsGroup.subscribe(r)());
		g.children[0].position.z = 3;
		t.pokeScene();
		return Date.now();
	});
	await page.waitForTimeout(4000);
	const hiddenCopy = await latest();
	h.check(!!hiddenCopy && hiddenCopy.ts > hiddenEditAt, 'a change on a hidden page is on disk within 4 s');

	// --- 3. a failed write leaves the older copy, and the restore says so ---------------------------
	const failed = await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		const g = await new Promise((r) => t.objectsGroup.subscribe(r)());
		await t.autosave.saveNow();
		const before = g.children.length;
		t.commandsHandler.sceneCommand('/create box');
		t.commandsHandler.sceneCommand('/create box');
		// aimed at the autosave store: "the next transaction" could be another write of the app, and then the
		// save this row wants broken went through
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			const request = put.call(this, value, key);
			// every one until this page is gone: a write already running, or the hidden page's second try, took the only
			// break before, and the changes were saved after all
			if (key === 'latest') this.transaction.abort();
			return request;
		};
		await t.autosave.saveNow();
		let st;
		t.autosave.autosaveStatus.subscribe((v) => (st = v))();
		return { before, error: st.lastError };
	});
	h.check(!!failed.error, 'setup: the write after the change failed');
	const o3 = await closeAndReopen();
	h.check(o3.objects === failed.before, `the offer is the older copy (${o3.objects} objects)`);
	h.check(o3.newerChangeAt > 0, 'the offer knows a change came after this copy');
	const line = await page.locator('#restore-session-older').textContent({ timeout: 5000 }).catch(() => '');
	h.check(/older than your last change/.test(line || ''), 'the restore prompt says the copy is older than the last change');

	// --- 4. restored and saved again: the copy is current, the line is gone ------------------------
	await page.evaluate(() => window.__tp.test.v1.autosave.restoreSnapshot());
	await page.waitForTimeout(2500);
	await page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	const o4 = await closeAndReopen();
	h.check(o4.newerChangeAt === 0, 'a copy that holds everything shows no older-copy line');
	h.check((await page.locator('#restore-session-older').count()) === 0, 'no older-copy line on the prompt');

	await page.evaluate(() => window.__tp.test.v1.autosave.dismissRestore());
	await h.finish(browser);
});
