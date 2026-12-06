// Q10 part 2 (a revision stamp per mesh), the crossing end to end: three same-tree tabs, then one of them as a viewer.
// A and B edit one mesh, C watches. "At the same moment" = each editor's `meshgeo` to the OTHER editor is held on
// the wire until both have committed (the watcher gets both at once, in commit order).
//   E1  A x B cross (the watcher gets the losing commit LAST): all three end on the lower peer id's commit, same
//       bytes + partition, same revision by the same author
//   E2  the toasts, read off the DOM: the replaced side is told "...their edit is kept, yours was replaced", the kept
//       side "...your edit is kept", the watcher nothing
//   E3  the replaced side presses Ctrl+Z: "Undo skipped: someone else changed this mesh after your step", nothing is
//       sent, the mesh stays on all three; the kept side's Ctrl+Z is an ordinary undo and reaches everyone
//   E4  the room in "Lock only while editing", the whole link between the editors held (a true crossing of the
//       edit claims too): the side that claimed FIRST holds the mesh, so its commit is kept on all three (here the
//       higher peer id: the lock decides, not the id); the other side is told "...yours was replaced" once and
//       never "your edit is kept"; both edit claims lapse, the loser's too (it sends an unlock)
//   E5  the watcher reloads and rejoins: same mesh, same revision; its own commit then applies on both editors
//   V1-V4 (unit row U9 end to end) the watcher is made a viewer: its own edit is never stamped; a FORGED stamped
//       `meshgeo` from it is dropped by both editors before the stamp is read (mesh, revision, drop count and toasts
//       unchanged); an editor's next commit still applies everywhere, the viewer's tab included
// Counterfactuals (never in the battery): Q10_CF=strip sends the editors' commits without the stamp (E1 E2 E4 red);
// Q10_CF=nogate leaves the viewer gate off (V2 red). The last row is the in-suite one: with the gate taken off one
// editor the same forged message applies there, so the gate was what dropped it.
const h = require('./helpers.cjs');

const Q10_CF = process.env.Q10_CF || '';
const REPLACED = 'changed this mesh at the same moment: their edit is kept, yours was replaced';
const KEPT = 'edited this mesh at the same moment: your edit is kept';
const UNDO_SKIPPED = 'Undo skipped: someone else changed this mesh after your step';
const LOCK_REJECT = 'so your change was not kept';

/** the mesh as comparable facts: FNV of the Float32 bytes and the stored partition */
const FACTS = (uuid) => {
	const s = window.__tp.test.v1;
	let g;
	s.objectsGroup.subscribe((v) => (g = v))();
	const geometry = g?.getObjectByProperty('uuid', uuid)?.geometry;
	if (!geometry?.attributes?.position) return null;
	const fnv = (array) => {
		const u8 = new Uint8Array(Float32Array.from(array).buffer);
		let x = 0x811c9dc5;
		for (let i = 0; i < u8.length; i++) x = Math.imul(x ^ u8[i], 0x01000193) >>> 0;
		return x.toString(16).padStart(8, '0');
	};
	const flat = geometry.index ? geometry.toNonIndexed() : geometry;
	const faces = s.meshTopology.readStoredFaces(geometry);
	return {
		tris: flat.attributes.position.count / 3,
		positions: fnv(flat.attributes.position.array),
		uvs: flat.attributes.uv ? fnv(flat.attributes.uv.array) : null,
		faces: faces ? JSON.stringify(faces) : null
	};
};
const facts = (peer, uuid) => peer.page.evaluate(FACTS, uuid);
const same = (a, b) => !!a && !!b && a.tris === b.tris && a.positions === b.positions && a.uvs === b.uvs && a.faces === b.faces;
const show = (f) => (f ? `${f.tris} tris pos ${f.positions} uv ${f.uvs}` : 'none');

/** this page's peer id */
const idOf = (peer) =>
	peer.page.evaluate(() => {
		let p;
		window.__tp.test.v1.peers.subscribe((v) => (p = v))();
		return p?.peer?.id ?? '';
	});
const openLinks = (peer) =>
	peer.page.evaluate(() => {
		let p;
		window.__tp.test.v1.peers.subscribe((v) => (p = v))();
		return Object.values(p?.connections ?? {}).filter((c) => c?.open).length;
	});
/** this page's revision of the mesh ({ n, by }) and its count of commits dropped by the order check */
const revOf = (peer, uuid) =>
	peer.page.evaluate(async (uuid) => {
		const m = await import('/src/lib/meshGeoApply.js');
		const r = m.meshRev(uuid);
		return { n: r.n, by: r.by, stale: m.meshRevStats().stale };
	}, uuid);
/** a positions-only commit (the vertex tools' path): 'lift' moves y > 0 up, 'push' z > 0 out, 'pull' x > 0 out */
const snapshotOp = (peer, uuid, kind) =>
	peer.page.evaluate(
		({ uuid, kind }) => {
			const s = window.__tp.test.v1;
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			// the triangle soup (a fresh box is indexed; a positions-only commit carries one vertex per corner)
			const geometry = g.getObjectByProperty('uuid', uuid).geometry;
			const before = Array.from((geometry.index ? geometry.toNonIndexed() : geometry).attributes.position.array);
			const after = before.slice();
			const [axis, by] = { lift: [1, 0.13], push: [2, 0.17], pull: [0, 0.19] }[kind];
			for (let i = 0; i < after.length; i += 3) if (after[i + axis] > 1e-4) after[i + axis] += by;
			return s.faceEdit.commitMeshGeoSnapshot(uuid, before, after);
		},
		{ uuid, kind }
	);
/** the wire tap: every `meshgeo` this page sends is noted; the ones for `holdTo` wait until `__q10.release()` */
const tapWire = (peer, holdTo, cf, holdAll = false) =>
	peer.page.evaluate(
		({ holdTo, cf, holdAll }) => {
			let p;
			window.__tp.test.v1.peers.subscribe((v) => (p = v))();
			const q = (window.__q10 ??= { sent: [], held: [], holdTo: null, raw: null });
			q.holdTo = holdTo;
			q.holdAll = holdAll;
			if (q.raw) return;
			q.raw = p.sendTo;
			p.sendTo = function (peerId, conn, payload) {
				if (payload?.type === 'meshgeo') {
					if (cf === 'strip') {
						delete payload.rev;
						delete payload.on;
					}
					q.sent.push({ to: peerId, rev: payload.rev ?? null, on: payload.on ?? null });
					if (q.holdTo && peerId === q.holdTo) {
						q.held.push([peerId, conn, payload]);
						return true;
					}
				}
				else if (q.holdAll && q.holdTo && peerId === q.holdTo) {
					// E4: the edit claim (`lock`) travels with the commit, so the whole link waits, in order
					q.held.push([peerId, conn, payload]);
					return true;
				}
				return q.raw.call(this, peerId, conn, payload);
			};
			q.release = () => {
				q.holdTo = null;
				const n = q.held.filter((a) => a[2]?.type === 'meshgeo').length;
				for (const a of q.held.splice(0)) q.raw.call(p, ...a);
				return n;
			};
		},
		{ holdTo: holdTo ?? null, cf, holdAll }
	);
const sentBy = (peer) => peer.page.evaluate(() => window.__q10.sent.splice(0));
/** every toast card this page shows from now on, as text (a toast is gone after a few seconds: the DOM is watched) */
const watchToasts = (peer) =>
	peer.page.evaluate(() => {
		if (window.__toasts) return;
		const seen = (window.__toasts = []);
		const live = new Set();
		const scan = () => {
			const now = new Set();
			for (const el of document.querySelectorAll('.tp-toast')) {
				const text = (el.textContent ?? '').trim();
				if (!text) continue;
				now.add(text);
				if (!live.has(text)) seen.push(text);
			}
			live.clear();
			for (const text of now) live.add(text);
		};
		new MutationObserver(scan).observe(document.body, { childList: true, subtree: true, characterData: true });
		scan();
	});
/** the toasts shown since the last call whose words contain `part` */
const toastsWith = async (peer, part) => (await peer.page.evaluate(() => window.__toasts.slice())).filter((t) => t.includes(part));
const clearToasts = (peer) => peer.page.evaluate(() => void window.__toasts.splice(0));
const unlocked = (peer, uuid, label) =>
	h.eventually(
		() =>
			peer.page.evaluate((uuid) => {
				let locks;
				window.__tp.test.v1.lockedObjects?.subscribe((v) => (locks = v))();
				return !(locks ?? []).some((entry) => entry[1] === uuid);
			}, uuid),
		(free) => free === true,
		label,
		20000
	);
const modeOn = (peer) =>
	peer.page.evaluate(() => {
		let v;
		window.__tp.test.v1.lockMode.lockMode.subscribe((x) => (v = x))();
		return v.mode;
	});
const ctrlZ = async (peer) => {
	await peer.page.bringToFront();
	await peer.page.evaluate(() => document.activeElement?.blur?.());
	await peer.page.keyboard.press('Control+z');
};

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPageQuiet(browser, 'B', [A]);
	await h.connect(B, A);
	const C = await h.setupPageQuiet(browser, 'C', [A, B]);
	await h.connect(C, A);
	for (const p of [A, B, C]) await h.eventually(() => openLinks(p), (n) => n >= 2, 'every tab is linked to the two others (premise)', 60000);

	const uuid = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		await new Promise((r) => setTimeout(r, 400));
		s.objectActions.deselectObject();
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		return g.children[g.children.length - 1].uuid;
	});
	for (const p of [B, C]) await h.eventually(() => facts(p, uuid), (f) => !!f && f.tris === 12, 'the box is on every tab (premise)', 30000);
	for (const p of [A, B, C]) {
		await unlocked(p, uuid, 'nobody holds the box (premise)');
		await watchToasts(p);
	}
	const [idA, idB] = [await idOf(A), await idOf(B)];
	const [W, Z] = idA < idB ? [A, B] : [B, A]; // the lower peer id keeps its edit
	const [idW, idZ] = idA < idB ? [idA, idB] : [idB, idA];
	console.log(`[crossed] kept side ${idW}, replaced side ${idZ}, watcher ${await idOf(C)}${Q10_CF ? ' (Q10_CF=' + Q10_CF + ')' : ''}`);
	const all3 = async () => [await facts(A, uuid), await facts(B, uuid), await facts(C, uuid)];

	/** both editors commit while each one's commit to the other is held; `first` commits first (C gets the other one last) */
	const cross = async (row, first, kinds, holdAll = false) => {
		for (const p of [A, B, C]) await clearToasts(p);
		await tapWire(W, idZ, Q10_CF, holdAll);
		await tapWire(Z, idW, Q10_CF, holdAll);
		await sentBy(W);
		await sentBy(Z);
		const second = first === W ? Z : W;
		const start = await revOf(C, uuid);
		const done = {};
		for (const p of [first, second]) {
			h.check((await snapshotOp(p, uuid, p === W ? kinds[0] : kinds[1])) === true, `${row}. ${p === W ? 'the kept side' : 'the replaced side'} commits (premise)`);
			done[p === W ? 'W' : 'Z'] = await facts(p, uuid);
			if (p === first) await h.eventually(() => facts(C, uuid), (f) => same(f, done[first === W ? 'W' : 'Z']), `${row}. the watcher got the first commit (premise)`, 20000);
		}
		h.check(!same(done.W, done.Z), `${row}. the two commits differ (premise)`);
		const before = { W: await revOf(W, uuid), Z: await revOf(Z, uuid) };
		h.check(
			Q10_CF === 'strip' || (before.W.n === start.n + 1 && before.Z.n === start.n + 1 && before.W.by === idW && before.Z.by === idZ),
			`${row}. both commits are revision ${start.n + 1}, each by its own tab (premise)`
		);
		const freed = [await W.page.evaluate(() => window.__q10.release()), await Z.page.evaluate(() => window.__q10.release())];
		h.check(freed[0] === 1 && freed[1] === 1, `${row}. one commit was held each way (premise, ${freed})`);
		return { done, before, start };
	};

	// ---- E1 -----------------------------------------------------------------------------------------------
	console.log('\n=== E1. two editors commit at the same moment ===');
	const pre1 = await facts(A, uuid);
	const x1 = await cross('E1', W, ['push', 'lift']);
	await h.eventually(all3, (f) => f.every((x) => same(x, x1.done.W)), 'E1. both editors and the watcher end on the SAME mesh: the lower peer id\'s commit (bytes, uvs, partition)', 20000);
	{
		const f = await all3();
		if (!f.every((x) => same(x, x1.done.W))) console.log(`[crossed] E1 kept ${show(x1.done.W)} | A ${show(f[0])} | B ${show(f[1])} | C ${show(f[2])}`);
		const r = [await revOf(W, uuid), await revOf(Z, uuid), await revOf(C, uuid)];
		h.check(r.every((x) => x.n === x1.start.n + 1 && x.by === idW), `E1. ...and all three hold revision ${x1.start.n + 1} by the kept side (${r.map((x) => x.n + ':' + (x.by === idW ? 'kept' : x.by === idZ ? 'replaced' : x.by)).join(' ')})`);
		h.check(r[0].stale === x1.before.W.stale + 1, `E1. ...the kept side dropped the late commit (${x1.before.W.stale} -> ${r[0].stale})`);
		h.check(r[2].stale === x1.start.stale + 1, `E1. ...and so did the watcher, which got it last (${x1.start.stale} -> ${r[2].stale})`);
	}

	// ---- E2 -----------------------------------------------------------------------------------------------
	console.log('\n=== E2. the words, in the DOM ===');
	await h.eventually(() => toastsWith(Z, REPLACED), (t) => t.length === 1, 'E2. the replaced side shows one toast "...their edit is kept, yours was replaced"', 8000);
	await h.eventually(() => toastsWith(W, KEPT), (t) => t.length === 1, 'E2. the kept side shows one toast "...your edit is kept"', 8000);
	const keptAt = Date.now();
	h.check((await toastsWith(W, REPLACED)).length === 0 && (await toastsWith(Z, KEPT)).length === 0, 'E2. ...neither side shows the other side\'s words');
	{
		const c = await C.page.evaluate(() => window.__toasts.slice());
		h.check(!c.some((t) => t.includes('at the same moment')), `E2. the watcher is told nothing (${JSON.stringify(c)})`);
	}

	// ---- E3 -----------------------------------------------------------------------------------------------
	console.log('\n=== E3. Ctrl+Z after the loss ===');
	await sentBy(Z);
	const r3 = await revOf(Z, uuid);
	await ctrlZ(Z);
	await h.eventually(() => toastsWith(Z, UNDO_SKIPPED), (t) => t.length >= 1, 'E3. the replaced side presses Ctrl+Z: "Undo skipped: someone else changed this mesh after your step"', 8000);
	await Z.page.waitForTimeout(1500);
	h.check((await all3()).every((x) => same(x, x1.done.W)), 'E3. ...the mesh is unchanged on all three');
	{
		const sent = await sentBy(Z);
		const r = await revOf(Z, uuid);
		h.check(sent.length === 0 && r.n === r3.n && r.by === r3.by, `E3. ...nothing was sent and the revision did not move (${sent.length} sent, ${r3.n} -> ${r.n})`);
	}
	await ctrlZ(W);
	await h.eventually(all3, (f) => f.every((x) => same(x, pre1)), 'E3. the kept side\'s Ctrl+Z is an ordinary undo: all three are back on the mesh before the crossing', 20000);
	{
		const r = [await revOf(W, uuid), await revOf(Z, uuid), await revOf(C, uuid)];
		h.check(Q10_CF === 'strip' || r.every((x) => x.n === r3.n + 1 && x.by === idW), `E3. ...as revision ${r3.n + 1} by the kept side (${r.map((x) => x.n).join(' ')})`);
	}

	// ---- E4 -----------------------------------------------------------------------------------------------
	console.log('\n=== E4. "Lock only while editing" ===');
	h.check(await A.page.evaluate(() => window.__tp.test.v1.lockMode.setLockMode('edit')), 'E4. the host sets "Lock only while editing" (premise)');
	for (const p of [B, C]) await h.eventually(() => modeOn(p), (m) => m === 'edit', 'E4. ...and the room follows (premise)', 20000);
	await W.page.waitForTimeout(Math.max(0, 5600 - (Date.now() - keptAt))); // the kept side's words: once per mesh per 5 s
	const x4 = await cross('E4', Z, ['pull', 'lift'], true);
	await W.page.waitForTimeout(2500);
	// W is the lower id (the side the stamp alone keeps); Z committed first, so Z holds the edit claim
	await h.eventually(all3, (f) => f.every((x) => same(x, x4.done.Z)), 'E4. the same crossing in this mode: all three end on the commit of the side that claimed first', 20000);
	{
		const f = await all3();
		if (!f.every((x) => same(x, x4.done.Z))) console.log(`[crossed] E4 holder ${show(x4.done.Z)} | A ${show(f[0])} | B ${show(f[1])} | C ${show(f[2])}`);
		const r = [await revOf(W, uuid), await revOf(Z, uuid), await revOf(C, uuid)];
		h.check(Q10_CF === 'strip' || r.every((x) => x.n === x4.start.n + 1 && x.by === idZ), `E4. ...at revision ${x4.start.n + 1} by that side (${r.map((x) => x.n + ':' + (x.by === idW ? 'lower id' : x.by === idZ ? 'holder' : x.by)).join(' ')})`);
	}
	await h.eventually(() => toastsWith(W, REPLACED), (t) => t.length === 1, 'E4. the side whose edit is gone is told "...yours was replaced" once', 8000);
	h.check((await toastsWith(W, KEPT)).length === 0, 'E4. ...and is never told "your edit is kept"');
	h.check((await toastsWith(Z, REPLACED)).length === 0 && (await toastsWith(C, REPLACED)).length + (await toastsWith(C, KEPT)).length === 0, 'E4. the holder and the watcher are not told their edit was replaced');
	{
		const rejects = (await toastsWith(W, LOCK_REJECT)).length + (await toastsWith(Z, LOCK_REJECT)).length + (await toastsWith(C, LOCK_REJECT)).length;
		h.check(rejects <= 1, `E4. at most one "is editing ..., so your change was not kept" toast (${rejects})`);
	}
	for (const p of [A, B, C]) await unlocked(p, uuid, 'E4. both edit claims lapse, the loser\'s too: the box is free again');
	h.check(await A.page.evaluate(() => window.__tp.test.v1.lockMode.setLockMode('select')), 'E4. the host goes back to "Lock while selected"');
	for (const p of [B, C]) await h.eventually(() => modeOn(p), (m) => m === 'select', 'E4. ...and the room follows', 20000);

	// ---- E5 -----------------------------------------------------------------------------------------------
	console.log('\n=== E5. the watcher reloads and rejoins ===');
	const r5 = await revOf(W, uuid);
	await C.page.reload({ waitUntil: 'domcontentloaded' });
	await C.page.waitForFunction(() => !!window.__tp?.test?.v1?.peers, null, { timeout: 150000 });
	await h.eventually(() => openLinks(C), (n) => n >= 2, 'E5. the watcher rejoined both editors after its reload (premise)', 90000);
	await h.eventually(() => facts(C, uuid), (f) => same(f, x4.done.Z), 'E5. the rejoined watcher holds the same mesh', 60000);
	{
		const r = await revOf(C, uuid);
		h.check(Q10_CF === 'strip' || (r.n === r5.n && r.by === r5.by), `E5. ...and the same revision, taken with the object (${r.n} vs ${r5.n}, same author: ${r.by === r5.by})`);
	}
	const idC = await idOf(C);
	await watchToasts(C);
	await tapWire(C, null, '');
	for (const p of [A, B, C]) await unlocked(p, uuid, 'E5. nobody holds the box (premise)');
	h.check((await snapshotOp(C, uuid, 'push')) === true, 'E5. the watcher commits (premise)');
	const c5 = await facts(C, uuid);
	await h.eventually(all3, (f) => f.every((x) => same(x, c5)) && !same(c5, x4.done.Z), 'E5. the watcher\'s commit applies on both editors', 20000);
	{
		const r = [await revOf(A, uuid), await revOf(B, uuid), await revOf(C, uuid)];
		h.check(Q10_CF === 'strip' || r.every((x) => x.n === r5.n + 1 && x.by === idC), `E5. ...as revision ${r5.n + 1} by the watcher (${r.map((x) => x.n).join(' ')})`);
	}

	// ---- V (U9 end to end) --------------------------------------------------------------------------------
	console.log('\n=== V. the watcher is a viewer ===');
	const EDIT_TYPES = ['meshgeo', 'object', 'verts', 'geometry', 'delete', 'move'];
	const gate = (peer, on) =>
		peer.page.evaluate(
			async ({ idC, types, on }) => {
				const s = window.__tp.test.v1;
				const ch = await s.cloudHooks;
				ch.setCapabilityProvider(on ? (peerId, type) => !(peerId === idC && types.includes(type)) : null);
			},
			{ idC, types: EDIT_TYPES, on }
		);
	if (Q10_CF !== 'nogate') for (const p of [A, B]) await gate(p, true);
	await C.page.evaluate(async (idC) => {
		const ch = await window.__tp.test.v1.cloudHooks;
		ch.rolesInfo.set({ myId: idC, myRole: 'viewer', amAdmin: false, order: ['viewer', 'editor', 'admin'], roleOf: (id) => (id === idC ? 'viewer' : 'editor'), setRole: () => {} });
	}, idC);
	h.check(await C.page.evaluate(async () => (await window.__tp.test.v1.objectPermissions).isViewer()), 'V. the watcher\'s tab knows it is a viewer (premise)');
	for (const p of [A, B, C]) await clearToasts(p);
	const v0 = { A: await revOf(A, uuid), B: await revOf(B, uuid), C: await revOf(C, uuid) };
	await sentBy(C);

	// V1: the viewer's own edit (its tab's copy only) never takes a stamp
	await snapshotOp(C, uuid, 'lift');
	await C.page.waitForTimeout(1500);
	{
		const sent = await sentBy(C);
		const r = await revOf(C, uuid);
		h.check(sent.every((m) => m.rev === null && m.on === null), `V1. a viewer's own mesh edit is never stamped (${sent.length} sent, stamps: ${sent.map((m) => m.rev).join(',') || 'none'})`);
		h.check(r.n === v0.C.n && r.by === v0.C.by, `V1. ...and its own revision of the mesh does not move (${v0.C.n} -> ${r.n})`);
		h.check(same(await facts(A, uuid), c5) && same(await facts(B, uuid), c5), 'V1. ...the editors keep their mesh');
	}

	// V2: a modified viewer client forges a stamped commit, one revision ahead, straight down both links
	const forge = (to) =>
		C.page.evaluate(
			async ({ uuid, to, n, by }) => {
				const s = window.__tp.test.v1;
				let p, g;
				s.peers.subscribe((v) => (p = v))();
				s.objectsGroup.subscribe((v) => (g = v))();
				const m = await import('/src/lib/meshCommit.js');
				const positions = Array.from(g.getObjectByProperty('uuid', uuid).geometry.attributes.position.array).map((v, i) => (i % 3 === 1 ? v - 0.31 : v));
				let sent = 0;
				for (const id of to) {
					const msg = m.meshGeoMessage(uuid, positions);
					msg.rev = n + 1;
					msg.on = by;
					if (p.connections[id]?.open) {
						(window.__q10?.raw ?? p.sendTo).call(p, id, p.connections[id], msg);
						sent++;
					}
				}
				return sent;
			},
			{ uuid, to, n: v0.A.n, by: v0.A.by }
		);
	h.check((await forge([idA, idB])) === 2, 'V2. the viewer\'s tab sends a forged stamped meshgeo to both editors (premise)');
	h.check((await h.caughtUp(C, A, 20000)) !== false && (await h.caughtUp(C, B, 20000)) !== false, 'V2. both editors have dispatched it (premise)');
	await A.page.waitForTimeout(1000);
	{
		const [fa, fb] = [await facts(A, uuid), await facts(B, uuid)];
		h.check(same(fa, c5) && same(fb, c5), `V2. a viewer's stamped meshgeo is dropped: both editors keep their mesh (A ${show(fa)} | B ${show(fb)})`);
		const [ra, rb] = [await revOf(A, uuid), await revOf(B, uuid)];
		h.check(ra.n === v0.A.n && ra.by === v0.A.by && rb.n === v0.B.n && rb.by === v0.B.by, `V2. ...their revision is untouched (A ${v0.A.n} -> ${ra.n}, B ${v0.B.n} -> ${rb.n})`);
		h.check(ra.stale === v0.A.stale && rb.stale === v0.B.stale, 'V2. ...it never reached the order check (dropped by type first: no drop counted)');
		const told = [...(await toastsWith(A, 'at the same moment')), ...(await toastsWith(B, 'at the same moment'))];
		h.check(told.length === 0, `V2. ...and nobody is told anything (${JSON.stringify(told)})`);
	}

	// V3: the next real commit applies everywhere, the viewer's tab (which holds its own local edit) included
	h.check((await snapshotOp(A, uuid, 'pull')) === true, 'V3. an editor commits (premise)');
	const a6 = await facts(A, uuid);
	await h.eventually(all3, (f) => f.every((x) => same(x, a6)), 'V3. an editor\'s next commit applies on the other editor and on the viewer\'s tab', 20000);
	{
		const r = [await revOf(A, uuid), await revOf(B, uuid), await revOf(C, uuid)];
		h.check(Q10_CF === 'strip' || r.every((x) => x.n === v0.A.n + 1 && x.by === idA), `V3. ...as revision ${v0.A.n + 1} by that editor on all three (${r.map((x) => x.n).join(' ')})`);
	}

	// V4 (the counterfactual, in the suite): the gate off on B only -> the same forged message applies there
	await gate(B, false);
	const b7 = await revOf(B, uuid);
	const forged = await C.page.evaluate(
		async ({ uuid, id, n, by }) => {
			const s = window.__tp.test.v1;
			let p, g;
			s.peers.subscribe((v) => (p = v))();
			s.objectsGroup.subscribe((v) => (g = v))();
			const m = await import('/src/lib/meshCommit.js');
			const positions = Array.from(g.getObjectByProperty('uuid', uuid).geometry.attributes.position.array).map((v, i) => (i % 3 === 1 ? v - 0.31 : v));
			const msg = m.meshGeoMessage(uuid, positions);
			msg.rev = n + 1;
			msg.on = by;
			(window.__q10?.raw ?? p.sendTo).call(p, id, p.connections[id], msg);
			return true;
		},
		{ uuid, id: idB, n: b7.n, by: b7.by }
	);
	h.check(forged, 'V4. the same forged message again, to B only, whose gate is now off (premise)');
	await h.eventually(() => revOf(B, uuid), (r) => r.n === b7.n + 1 && r.by === idC, 'V4. without the viewer gate the forged commit applies (so the gate was what dropped it)', 20000);
	h.check(!same(await facts(B, uuid), a6) && same(await facts(A, uuid), a6), 'V4. ...B\'s mesh changed, A (gate on) kept its own');

	await h.finish(browser);
});
