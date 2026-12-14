// 71 TR7 — PER-PEER EDIT AND CHAT LIMITS, two real peers. A floods B (B hosts, so A is limited):
//   1 chat: 60 at once, B keeps the burst and drops the rest; B's toast names A; A is told to slow down
//   2 it refills: a message after a pause arrives
//   3 ordinary work is untouched: 200 new objects in one go all land (an agent batch, a paste)
//   4 edits: past the burst only the refill gets through (counted at the gate: rateGateStats), and B's toast says so
//   5 counterfactual: Off passes everything
//   6 the session host is exempt: B floods A, nothing is dropped
//   7 the row in Settings ▸ Connection sets it and it survives
const h = require('./helpers.cjs');

const inPage = (peer, body, arg) =>
	peer.page.evaluate(
		([src, a]) => {
			let pc = null;
			window.__tp.test.v1.peers.subscribe((v) => (pc = v))();
			return Object.getPrototypeOf(async function () {}).constructor('s', 'pc', 'arg', src)(window.__tp?.test.v1, pc, a);
		},
		[body, arg ?? null]
	);
const sendN = (peer, make, n) => inPage(peer, `for (let i = 0; i < arg.n; i++) pc.broadcast(eval(arg.make)(i)); return arg.n;`, { make: String(make), n });
const chatCount = (peer, tag) => inPage(peer, `let v; s.messages.subscribe((x) => (v = x))(); return (v || []).filter((m) => String(m.text).startsWith(arg)).length;`, tag);
const objects = (peer) => inPage(peer, `let g; s.objectsGroup.subscribe((v) => (g = v))(); return g.children.length;`);
const toast = (peer, re) => peer.page.evaluate((r) => [...document.querySelectorAll('.tp-toast')].some((t) => new RegExp(r).test(t.textContent || '')), re);
// protocol 2: a new object travels as itself (`object` + `made`, geometries.sendCreated), counted as one edit
const box = (base) => `(i) => { const id = (k) => '${base}' + String(i).padStart(4, '0') + '-000' + k + '-4000-8000-000000000000'; return { type: 'object', made: true, element: { metadata: { version: 4.7, type: 'Object', generator: 'Object3D.toJSON' }, geometries: [{ uuid: id(1), type: 'BoxGeometry', width: 1, height: 1, depth: 1 }], materials: [{ uuid: id(2), type: 'MeshStandardMaterial', color: 16777215 }], object: { uuid: id(0), type: 'Mesh', name: 'Box', layers: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], geometry: id(1), material: id(2) } }, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }; }`;

h.run(async () => {
	const browser = await h.launch();
	const B = await h.setupPage(browser, 'B');
	const A = await h.setupPageQuiet(browser, 'A', [B]);
	await h.connect(A, B, 2000); // A dials, B approves: B is the session host for A
	const hostOfA = await inPage(A, `let v; s.connectionState.sessionHost.subscribe((x) => (v = x))(); return v;`);
	h.check(hostOfA === B.id, `setup: B hosts (${hostOfA})`);

	// ---- 1 chat
	const chat = (tag) => `(i) => ({ type: 'chat', message: '${tag}' + i, sender: 'A', id: '${tag}' + i, at: Date.now() })`;
	await sendN(A, chat('flood-'), 60);
	await h.eventually(() => chatCount(B, 'flood-'), (n) => n >= 12, '1.1 the burst of chat arrives');
	await B.page.waitForTimeout(1500);
	const got = await chatCount(B, 'flood-');
	h.check(got >= 12 && got <= 15, `1.2 and the rest of 60 is dropped (${got})`);
	h.check(await toast(B, 'is sending too many chat messages'), '1.3 the receiver is told who');
	await h.eventually(() => toast(A, 'very fast'), (v) => v === true, '1.4 the sender is told to slow down');

	// ---- 2 it refills
	await A.page.waitForTimeout(3000);
	await sendN(A, chat('after-'), 1);
	await h.eventually(() => chatCount(B, 'after-'), (n) => n === 1, '2.1 after a pause a message arrives');

	// ---- 3 an ordinary big batch
	const before = await objects(B);
	await sendN(A, box('aaaaaaaa'.slice(0, 4)), 200);
	await h.eventually(() => objects(B), (n) => n === before + 200, '3.1 200 new objects in one go all land', 30000);

	// ---- 4 edits past the burst, on Strict. Renames, because they are cheap: B takes tens of ms to build each new
	// object, so a flood of creates reaches its gate slower than Strict's refill and proves nothing.
	const target = 'aaaa0000-0000-4000-8000-000000000000';
	const rename = `(i) => ({ type: 'name', uuid: '${target}', name: 'flood-' + i })`;
	// 71-rooms (re-check on 1.74): count the renames B APPLIES (a setter on the target, test-only). The old
	// measure — "the last name to land is short of #999" — is a coin flip on 1.74, where the flood reaches B
	// over ~0.5 s: Strict's 20/s refill admits a few late renames, and one of them may be #999 itself.
	const COUNT = `const o = (() => { let g; s.objectsGroup.subscribe((v) => (g = v))(); return g.getObjectByProperty('uuid', arg); })();
		let v = o.name; window.__renames = []; Object.defineProperty(o, 'name', { configurable: true, get: () => v, set: (x) => { v = x; window.__renames.push(x); } }); return true;`;
	const applied = () => B.page.evaluate(() => window.__renames ?? []);
	h.check(await inPage(B, COUNT, target), '4.0 B counts the renames it applies');
	await inPage(B, `s.peerRateGate.peerRateLimits.set('strict');`);
	const tSend = Date.now();
	await sendN(A, rename, 1000);
	const sendMs = Date.now() - tSend;
	await h.eventually(() => toast(B, 'is sending too many edits'), (v) => v === true, '4.1 the receiver is told', 15000);
	await B.page.waitForTimeout(1500);
	const strictApplied = await applied();
	// Strict = a burst of 120, then 20 a second. How many get through depends on how long the receiver takes to
	// work through the flood (a loaded Deck: 14..44 s for 1000 renames), so the bound is the bucket's own sum over
	// the time between the gate's first and last decision on a rename (rateGateStats), plus a little slack
	const nameGate = () => inPage(B, `return s.peerRateGate.rateGateStats().byType.name ?? { ok: 0, refused: 0 };`);
	await h.eventually(nameGate, (r) => r.ok + r.refused >= 1000, '4.1b the receiver has worked through the flood', 90000);
	const g = await nameGate();
	const spanS = (g.last - g.first) / 1000;
	const bound = Math.ceil(120 + 20 * spanS) + 5;
	h.check(g.refused > 0 && g.ok + g.refused === 1000, `4.2a the gate decided every rename and refused some (${g.ok} passed, ${g.refused} refused)`);
	const strictNow = await applied();
	h.check(strictNow.length >= 119 && strictNow.length <= bound && strictNow.length === g.ok, `4.2 Strict lets through the burst and the refill only: ${strictNow.length} applied <= ${bound} (120 + 20/s over ${spanS.toFixed(1)} s)`);
	h.check(strictApplied[0] === 'flood-0' && strictApplied.slice(0, 119).every((n, k) => n === 'flood-' + k), '4.3 …the first 119 in order (the burst)');

	// ---- 5 Off passes everything
	await inPage(B, `s.peerRateGate.peerRateLimits.set('off'); window.__renames = [];`);
	await A.page.waitForTimeout(100);
	await sendN(A, chat('free-'), 60);
	await sendN(A, rename, 1000);
	await h.eventually(() => applied().then((a) => a.length), (n) => n === 1000, '5.0 with limits off all 1000 renames are applied', 90000);
	const offApplied = await applied();
	const inOrder = offApplied.every((n, k) => n === 'flood-' + k);
	h.check(inOrder, `5.0b …in the order they were sent (${inOrder ? 'yes' : 'first out of order at #' + offApplied.findIndex((n, k) => n !== 'flood-' + k)})`);
	await h.eventually(() => chatCount(B, 'free-'), (n) => n === 60, '5.1 with limits off all 60 arrive', 15000);
	// ---- 5b 71-int: a scene transfer's groups are full state. A joiner sharing a scene sends one `group` (with a pose)
	// per Group; on Strict they used to be refused past 120, so children landed at the root and hidden ones reappeared.
	await inPage(B, `s.peerRateGate.peerRateLimits.set('strict');`);
	await A.page.waitForTimeout(100);
	// the receiver knows a transfer by its announcement (`loading` + the uuids, commandsHandler.sendObjects): what it
	// lists is not counted, the announcement itself is one edit
	await A.page.waitForTimeout(1000);
	await sendN(A, `() => ({ type: 'loading', count: 300, uuids: Array.from({ length: 300 }, (_, i) => 'abcd' + String(i).padStart(4, '0') + '-0000-4000-8000-000000000000') })`, 1);
	const groupsBefore = await objects(B);
	const groupGateBefore = await inPage(B, `return s.peerRateGate.rateGateStats().byType.group ?? { ok: 0, refused: 0 };`);
	await sendN(A, `(i) => ({ type: 'group', name: 'xfer-' + i, uuid: 'abcd' + String(i).padStart(4, '0') + '-0000-4000-8000-000000000000', groupparent: null, pos: [i * 0.01, 0, 0], rot: [0, 0, 0, 'XYZ'], scale: [1, 1, 1] })`, 300);
	await h.eventually(() => objects(B), (n) => n === groupsBefore + 300, '5b.1 on Strict, 300 groups of a shared scene all land', 60000);
	const groupGate = await inPage(B, `return s.peerRateGate.rateGateStats().byType.group ?? { ok: 0, refused: 0 };`);
	h.check(groupGate.refused === groupGateBefore.refused, `5b.2 …and the gate refused none of them (${groupGate.refused - groupGateBefore.refused} refused)`);
	// ---- 5c every new object a peer sends counts toward its edit rate: the same Groups with NO announcement, and
	// new objects that leave the `made` mark out, run into Strict's limit like any other edit
	const looseBefore = await inPage(B, `return s.peerRateGate.rateGateStats().byType.group ?? { ok: 0, refused: 0 };`);
	await sendN(A, `(i) => ({ type: 'group', name: 'loose-' + i, uuid: 'abce' + String(i).padStart(4, '0') + '-0000-4000-8000-000000000000', groupparent: null, pos: [i * 0.01, 0, 0], rot: [0, 0, 0, 'XYZ'], scale: [1, 1, 1] })`, 300);
	await h.eventually(async () => (await inPage(B, `return s.peerRateGate.rateGateStats().byType.group ?? { ok: 0, refused: 0 };`)).refused - looseBefore.refused, (n) => n > 0, '5c.1 on Strict, 300 Groups nobody announced are counted as edits (some refused)', 30000);
	await A.page.waitForTimeout(8000); // Strict's bucket fills again
	const plainBefore = await inPage(B, `return s.peerRateGate.rateGateStats().refused;`);
	await sendN(A, `(i) => { const m = (${box('bbbb')})(i); delete m.made; return m; }`, 300);
	await h.eventually(async () => (await inPage(B, `return s.peerRateGate.rateGateStats().refused;`)) - plainBefore, (n) => n > 0, '5c.2 ...and 300 new objects without the made mark are counted too', 30000);
	await inPage(B, `s.peerRateGate.peerRateLimits.set('normal');`);
	await A.page.waitForTimeout(6000); // Normal's bucket fills again before the rows below

	// ---- 6 the host is exempt
	await sendN(B, chat('host-'), 60);
	await h.eventually(() => chatCount(A, 'host-'), (n) => n === 60, '6.1 the session host is not limited', 15000);

	// ---- 7 the row
	await inPage(B, `s.settingsSection.set('connection'); s.settingsOpen.set(true);`);
	await B.page.locator('#row-peer-rate-limits').waitFor({ state: 'visible', timeout: 15000 });
	await B.page.locator('#peer-rate-limits-strict').click();
	await h.eventually(() => B.page.evaluate(() => localStorage.getItem('connect:rateLimits')), (v) => v === 'strict', '7.1 the row sets it, on this device');

	await h.finish(browser);
});
