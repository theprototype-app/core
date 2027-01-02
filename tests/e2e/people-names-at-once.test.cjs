// people-opens-late (owner card H, 18 Dec): AFTER A JOIN, PEOPLE SHOWS EVERY NAME AT ONCE. The profile (STATUS
// people-opens-late) found the earlier members of a session learnt a newcomer's name only over their OWN mesh link
// to it, 4-9 s after the host already had it (a nameless "Guest" row meanwhile), and a newcomer that picked its
// Guest number before the host's roster landed renamed itself a moment later on every screen. The host now
// re-shares a peer's own new name, and a joiner picks its number from the host's roster.
// Host A, then B and C join. Proof, from in-page roster clocks (one machine, one Date.now):
//   1. B holds C's name BEFORE its own link to C opens (base: only over that link, +0.3-0.4 s after it), and within
//      NAMES_MS (default 2500; headless frames on a loaded Mac spread it 0.2-1.6 s, base took 3.8-4.2 s) of the host;
//   2. C holds every name within NAMES_MS of its link to the host opening;
//   3. C's row took exactly one name on every page (no Guest N rename).
const h = require('./helpers.cjs');

const LIMIT = Number(process.env.NAMES_MS || 2500);

function recorder() {
	// @ts-ignore
	const R = (window.__names = { ev: /** @type {any[]} */ ([]) });
	const t = setInterval(() => {
		const v1 = /** @type {any} */ (window).__tp?.test?.v1;
		if (!v1?.userdata || !v1?.peers) return;
		clearInterval(t);
		v1.userdata.subscribe((/** @type {any[]} */ rows) => R.ev.push(['roster', Date.now(), (rows || []).map((r) => [r[0], r[1] || ''])]));
		/** @type {Set<string>} */ const open = new Set();
		v1.peers.subscribe((/** @type {any} */ pc) => {
			for (const id of pc?.openedPeers ?? []) if (!open.has(id)) { open.add(id); R.ev.push(['open', Date.now(), id]); }
		});
	}, 10);
}

/** first time `name` of `id` was non-empty in a page's roster after `from`, else null */
const namedAt = (/** @type {any[]} */ ev, /** @type {string} */ id, from = 0) => {
	const e = ev.find((x) => x[0] === 'roster' && x[1] >= from && x[2].some((/** @type {any} */ r) => r[0] === id && r[1]));
	return e ? e[1] : null;
};
/** every distinct name `id` had in a page's roster */
const namesOf = (/** @type {any[]} */ ev, /** @type {string} */ id) => [...new Set(ev.filter((x) => x[0] === 'roster').flatMap((x) => x[2].filter((/** @type {any} */ r) => r[0] === id && r[1]).map((/** @type {any} */ r) => r[1])))];

h.run(async () => {
	const browser = await h.launch();
	const vp = { context: { viewport: { width: 1280, height: 800 } } };
	const A = await h.setupPage(browser, 'A', vp);
	const B = await h.setupPageQuiet(browser, 'B', [A], vp);
	const C = await h.setupPageQuiet(browser, 'C', [A, B], vp);
	for (const p of [A, B, C]) {
		await p.page.addInitScript(recorder);
		await p.page.evaluate(recorder);
	}
	await h.connect(B, A);
	await h.connect(C, A);
	await h.eventually(
		() => B.page.evaluate((id) => /** @type {any} */ (window).__names.ev.some((/** @type {any} */ e) => e[0] === 'open' && e[2] === id), C.id),
		(v) => v === true,
		'B and C link to each other (the mesh formed)',
		30000
	);
	const ev = {};
	for (const p of [A, B, C]) ev[p.id] = await p.page.evaluate(() => /** @type {any} */ (window).__names.ev);

	const tHost = namedAt(ev[A.id], C.id);
	const tB = namedAt(ev[B.id], C.id);
	const bLinkC = ev[B.id].find((/** @type {any} */ e) => e[0] === 'open' && e[2] === C.id)?.[1] ?? null;
	console.log(`  C named on host at ${tHost}, on B +${tB && tHost ? tB - tHost : '?'} ms; B's own link to C +${bLinkC && tHost ? bLinkC - tHost : '?'} ms`);
	h.check(!!tB && !!bLinkC && tB < bLinkC, `B holds C's name before its own link to C opens (name ${tB && bLinkC ? tB - bLinkC : '?'} ms from that link)`);
	h.check(!!tHost && !!tB && tB - tHost <= LIMIT, `B holds C's name within ${LIMIT} ms of the host (took ${tB && tHost ? tB - tHost : 'never'} ms)`);

	const cOpen = ev[C.id].find((/** @type {any} */ e) => e[0] === 'open' && e[2] === A.id)?.[1] ?? 0;
	// a name can land a moment before the page's openedPeers says the link is open (the roster rides that link): 0
	const cAll = Math.max(...[A.id, B.id].map((id) => namedAt(ev[C.id], id) ?? Infinity));
	const cTook = Math.max(0, cAll - cOpen);
	console.log(`  C holds every name +${cTook} ms after its host link opened (${cAll - cOpen} ms raw)`);
	h.check(!!cOpen && cTook <= LIMIT, `the newcomer holds every name within ${LIMIT} ms of its host link (took ${cTook} ms)`);

	for (const p of [A, B, C]) {
		const names = namesOf(ev[p.id], C.id);
		h.check(names.length === 1, `${p === C ? 'C itself' : p === A ? 'the host' : 'B'} shows C under one name (${names.join(' -> ') || 'none'})`);
	}
	await h.finish(browser);
});
